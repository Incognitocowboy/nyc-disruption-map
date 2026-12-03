import { NextRequest, NextResponse } from "next/server";
import { SHARED_CACHE } from "@/lib/cache";
import { query } from "@/lib/db";
import { parseBbox } from "@/lib/geo";
import { CATEGORIES } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/incidents?bbox=w,s,e,n&categories=power,transit&status=active|all
 * Returns a GeoJSON FeatureCollection of incidents intersecting the box.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const bbox = parseBbox(sp.get("bbox"));
  const cats = (sp.get("categories") ?? "").split(",").filter((c) => (CATEGORIES as readonly string[]).includes(c));
  const status = sp.get("status") === "all" ? "all" : "active";

  const where = ["geom IS NOT NULL"];
  const params: unknown[] = [];
  if (bbox) {
    params.push(...bbox);
    where.push(`geom && ST_MakeEnvelope($1, $2, $3, $4, 4326)`);
  }
  if (cats.length) {
    params.push(cats);
    where.push(`category = ANY($${params.length}::incident_category[])`);
  }
  if (status === "active") where.push("status = 'active'");
  else where.push("(status = 'active' OR resolved_at > now() - interval '24 hours')");

  const rows = await query<{ feature: unknown }>(
    `SELECT json_build_object(
       'type', 'Feature',
       'id', i.id,
       -- Only severe transit trouble is drawn as a line on the map; everything else on a
       -- route ships as one point (enough to zoom to). Route shapes were most of the payload.
       'geometry', ST_AsGeoJSON(CASE
           WHEN i.source IN ('mta', 'mta_rt') AND i.severity < 3 THEN ST_PointOnSurface(i.geom)
           ELSE ST_SimplifyPreserveTopology(i.geom, 0.0001) END, 4)::json,
       'properties', json_build_object(
         'id', i.id, 'source', i.source, 'category', i.category, 'severity', i.severity,
         'title', i.title, 'description', i.description, 'status', i.status,
         'startedAt', i.started_at, 'updatedAt', i.updated_at,
         'affectedCount', i.affected_count, 'routes', i.routes, 'alertType', i.raw->>'alert_type', 'agencies', COALESCE(i.raw->'agencies', '[]'::jsonb),
         'confirmations', (SELECT count(*) FROM confirmations c WHERE c.incident_id = i.id)::int
       )
     ) AS feature
     FROM incidents i
     WHERE ${where.join(" AND ")}
     ORDER BY i.severity DESC, i.updated_at DESC
     LIMIT 3000`,
    params,
  );
  return NextResponse.json(
    { type: "FeatureCollection", features: rows.map((r) => r.feature) },
    { headers: SHARED_CACHE },
  );
}
