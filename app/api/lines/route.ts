import { NextResponse } from "next/server";
import { SHORT_CACHE } from "@/lib/cache";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/lines — live per-line delay summary for the subway. */
export async function GET() {
  const rows = await query(
    `SELECT l.route_id AS "routeId", l.trains, l.matched, l.median_delay_s AS "medianDelayS",
            l.p90_delay_s AS "p90DelayS", l.late_trains AS "lateTrains", l.updated_at AS "updatedAt",
            r.color
       FROM line_status l
       LEFT JOIN transit_routes r ON r.agency_id = 'MTASBWY' AND r.route_id = l.route_id
      ORDER BY l.route_id`,
  );
  return NextResponse.json({ lines: rows }, { headers: SHORT_CACHE });
}
