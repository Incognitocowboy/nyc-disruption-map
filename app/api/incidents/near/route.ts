import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/incidents/near?lat=40.7&lng=-73.9&radius=800
 * "What's affecting me?" Active incidents within `radius` meters, nearest
 * first. Distance is measured on the geography type (true meters), and the
 * geometry && expand() prefilter lets the GiST index do the heavy lifting.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const lat = Number(sp.get("lat"));
  const lng = Number(sp.get("lng"));
  const radius = Math.min(Math.max(Number(sp.get("radius") ?? 800), 50), 5000);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json({ error: "lat and lng are required numbers" }, { status: 400 });
  }
  const rows = await query(
    `WITH me AS (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326) AS g)
     SELECT i.id, i.source, i.category, i.severity, i.title, i.description, i.started_at AS "startedAt",
            i.affected_count AS "affectedCount", i.routes,
            round(ST_Distance(i.geom::geography, me.g::geography))::int AS "distanceM"
       FROM incidents i, me
      WHERE i.status = 'active'
        AND i.geom && ST_Expand(me.g, $3 / 70000.0)   -- cheap index prefilter (~deg)
        AND ST_DWithin(i.geom::geography, me.g::geography, $3)
      ORDER BY "distanceM", i.severity DESC
      LIMIT 50`,
    [lng, lat, radius],
  );
  return NextResponse.json({ radius, incidents: rows });
}
