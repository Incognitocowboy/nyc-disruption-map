import { NextResponse } from "next/server";
import { SHARED_CACHE } from "@/lib/cache";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/hotspots — likely area-wide problems.
 *
 * Runs DBSCAN over active point-like incidents, per category, in
 * EPSG:2263 (NY State Plane Long Island, US feet) so the radius is a real
 * distance rather than degrees. A cluster needs 3+ incidents each within
 * 1,500 ft of a neighbor. Transit and weather are excluded: their
 * geometries are whole lines and zones, not reports of a spot.
 */
export async function GET() {
  const rows = await query(
    `WITH pts AS (
       SELECT id, category, severity, COALESCE(affected_count, 1) AS weight,
              ST_Transform(ST_PointOnSurface(geom), 2263) AS g
         FROM incidents
        WHERE status = 'active' AND geom IS NOT NULL AND category NOT IN ('transit', 'weather')
     ),
     clustered AS (
       SELECT *, ST_ClusterDBSCAN(g, eps := 1500, minpoints := 3)
                   OVER (PARTITION BY category) AS cid
         FROM pts
     )
     SELECT category,
            count(*)::int AS incidents,
            sum(weight)::int AS reports,
            max(severity)::int AS severity,
            ST_AsGeoJSON(ST_Transform(ST_Buffer(ST_ConvexHull(ST_Collect(g)), 250), 4326), 5)::json AS area,
            ST_AsGeoJSON(ST_Transform(ST_Centroid(ST_Collect(g)), 4326), 5)::json AS center
       FROM clustered
      WHERE cid IS NOT NULL
      GROUP BY category, cid
      ORDER BY sum(weight) DESC
      LIMIT 50`,
  );
  return NextResponse.json({ hotspots: rows }, { headers: SHARED_CACHE });
}
