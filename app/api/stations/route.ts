import { NextResponse } from "next/server";
import { DAILY_CACHE } from "@/lib/cache";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/stations — subway stations (GTFS parent stops) as GeoJSON, with
 * the routes that serve each one, for the clickable station layer.
 */
export async function GET() {
  const rows = await query<{ fc: unknown }>(
    `WITH served AS (
       SELECT station_id, array_agg(DISTINCT route_id ORDER BY route_id) AS routes
         FROM subway_arrivals GROUP BY station_id
     )
     SELECT json_build_object('type', 'FeatureCollection', 'features', COALESCE(json_agg(json_build_object(
       'type', 'Feature',
       'geometry', ST_AsGeoJSON(s.geom, 5)::json,
       'properties', json_build_object('id', s.stop_id, 'name', s.name, 'routes', COALESCE(v.routes, '{}'))
     )), '[]')) AS fc
     FROM transit_stops s
     LEFT JOIN served v ON v.station_id = s.stop_id
     WHERE s.agency_id = 'MTASBWY' AND s.parent_id IS NULL`,
  );
  return NextResponse.json(rows[0].fc, { headers: DAILY_CACHE });
}
