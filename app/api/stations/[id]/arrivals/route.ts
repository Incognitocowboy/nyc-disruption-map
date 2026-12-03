import { NextRequest, NextResponse } from "next/server";
import { SHORT_CACHE } from "@/lib/cache";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/stations/:id/arrivals — next trains at a station, both directions, with delays. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[A-Z0-9]{2,5}$/.test(id)) return NextResponse.json({ error: "Unknown station" }, { status: 400 });
  const [station] = await query<{ name: string }>(
    "SELECT name FROM transit_stops WHERE agency_id = 'MTASBWY' AND stop_id = $1", [id]);
  if (!station) return NextResponse.json({ error: "Unknown station" }, { status: 404 });
  const arrivals = await query(
    `SELECT a.route_id AS "routeId", a.direction, a.headsign, a.arrival_at AS "arrivalAt", a.delay_s AS "delayS",
            r.color
       FROM subway_arrivals a
       LEFT JOIN transit_routes r ON r.agency_id = 'MTASBWY' AND r.route_id = a.route_id
      WHERE a.station_id = $1 AND a.arrival_at > now() - interval '30 seconds'
      ORDER BY a.arrival_at
      LIMIT 40`,
    [id],
  );
  const [fresh] = await query<{ at: string | null }>("SELECT max(updated_at) AS at FROM line_status");
  return NextResponse.json(
    { id, name: station.name, updatedAt: fresh?.at ?? null, arrivals },
    { headers: SHORT_CACHE },
  );
}
