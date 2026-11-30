import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db";
import { inNyc } from "@/lib/geo";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const REPORTABLE = ["power", "internet", "cell", "water", "gas", "heat", "transit", "streetlight", "traffic_signal", "other"] as const;
const LABELS: Record<(typeof REPORTABLE)[number], string> = {
  power: "Power out", internet: "Internet down", cell: "No cell signal", water: "No water",
  gas: "Gas service problem", heat: "No heat", transit: "Transit problem",
  streetlight: "Street light out", traffic_signal: "Traffic signal out", other: "Service problem",
};

const Body = z.object({
  category: z.enum(REPORTABLE),
  severity: z.number().int().min(1).max(3),
  note: z.string().trim().max(400).optional().default(""),
  place: z.string().trim().min(2).max(80),
  lat: z.number(),
  lng: z.number(),
  clientId: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/),
});

/** Within this distance and time window, a matching report becomes a confirmation. */
const MERGE_METERS = 150;
const MERGE_HOURS = 3;

/**
 * POST /api/reports — a neighbor's report. If someone already reported the
 * same kind of problem within 150 m in the last 3 hours, this counts as a
 * confirmation of theirs instead of a new pin.
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!rateLimit(`report:${ip}`, 6, 60_000)) {
    return NextResponse.json({ error: "Too many reports from this connection. Wait a minute and try again." }, { status: 429 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid report", issues: parsed.error.issues }, { status: 400 });
  }
  const b = parsed.data;
  if (!inNyc(b.lng, b.lat)) {
    return NextResponse.json({ error: "This map covers the five boroughs only." }, { status: 400 });
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const near = await client.query<{ id: string }>(
      `SELECT id FROM incidents
        WHERE source = 'user' AND status = 'active' AND category = $1::incident_category
          AND started_at > now() - make_interval(hours => $4)
          AND ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $5)
        ORDER BY geom <-> ST_SetSRID(ST_MakePoint($2, $3), 4326)
        LIMIT 1
        FOR UPDATE`,
      [b.category, b.lng, b.lat, MERGE_HOURS, MERGE_METERS],
    );
    let id: string;
    let merged = false;
    if (near.rows[0]) {
      id = near.rows[0].id;
      merged = true;
      await client.query(
        "INSERT INTO confirmations (incident_id, client_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, b.clientId]);
      // Touch the row so listeners refresh and the 12 h expiry restarts.
      await client.query(
        "UPDATE incidents SET updated_at = now(), severity = GREATEST(severity, $2) WHERE id = $1", [id, b.severity]);
    } else {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO incidents (source, external_id, category, severity, title, description, geom, raw)
         VALUES ('user', gen_random_uuid()::text, $1::incident_category, $2, $3, NULLIF($4, ''),
                 ST_SetSRID(ST_MakePoint($5, $6), 4326), jsonb_build_object('clientId', $7::text))
         RETURNING id`,
        [b.category, b.severity, `${LABELS[b.category]} · ${b.place}`, b.note, b.lng, b.lat, b.clientId],
      );
      id = ins.rows[0].id;
    }
    await client.query("COMMIT");
    return NextResponse.json({ id, merged }, { status: merged ? 200 : 201 });
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
