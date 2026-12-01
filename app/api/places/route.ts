import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { inNyc } from "@/lib/geo";
import { rejectCrossSite, unauthorized } from "@/lib/http";
import { CATEGORIES } from "@/lib/types";

export const dynamic = "force-dynamic";
const MAX_PLACES = 10;

const Body = z.object({
  label: z.string().trim().min(1).max(40),
  address: z.string().trim().min(3).max(200),
  lat: z.number(),
  lng: z.number(),
  radiusM: z.number().int().min(100).max(3000).default(500),
  categories: z.array(z.enum(CATEGORIES)).max(CATEGORIES.length).default([]),
  minSeverity: z.number().int().min(1).max(3).default(2),
});

const SELECT = `SELECT id, label, address, radius_m AS "radiusM", categories::text[] AS categories, min_severity AS "minSeverity",
                       ST_X(geom) AS lng, ST_Y(geom) AS lat, created_at AS "createdAt"
                  FROM places`;

/** GET /api/places — your saved places. */
export async function GET() {
  const user = await currentUser();
  if (!user) return unauthorized();
  const places = await query(`${SELECT} WHERE user_id = $1 ORDER BY created_at`, [user.id]);
  return NextResponse.json({ places });
}

/** POST /api/places — save a place to watch. */
export async function POST(req: NextRequest) {
  const bad = rejectCrossSite(req);
  if (bad) return bad;
  const user = await currentUser();
  if (!user) return unauthorized();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the place details.", issues: parsed.error.issues }, { status: 400 });
  const b = parsed.data;
  if (!inNyc(b.lng, b.lat)) return NextResponse.json({ error: "Pick an address in the five boroughs." }, { status: 400 });
  const [{ n }] = await query<{ n: number }>("SELECT count(*)::int AS n FROM places WHERE user_id = $1", [user.id]);
  if (n >= MAX_PLACES) return NextResponse.json({ error: `You can save up to ${MAX_PLACES} places.` }, { status: 400 });
  const [place] = await query(
    `WITH ins AS (
       INSERT INTO places (user_id, label, address, geom, radius_m, categories, min_severity)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326), $6, $7::incident_category[], $8)
       RETURNING *)
     SELECT id, label, address, radius_m AS "radiusM", categories::text[] AS categories, min_severity AS "minSeverity",
            ST_X(geom) AS lng, ST_Y(geom) AS lat, created_at AS "createdAt" FROM ins`,
    [user.id, b.label, b.address, b.lng, b.lat, b.radiusM, b.categories, b.minSeverity],
  );
  return NextResponse.json({ place }, { status: 201 });
}
