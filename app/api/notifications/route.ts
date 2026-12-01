import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { rejectCrossSite, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/notifications — your recent alerts, newest first. */
export async function GET() {
  const user = await currentUser();
  if (!user) return unauthorized();
  const items = await query(
    `SELECT n.id, n.incident_id AS "incidentId", n.distance_m AS "distanceM", n.created_at AS "createdAt",
            n.read_at IS NOT NULL AS read, p.label AS "placeLabel",
            i.title, i.category, i.severity, i.status
       FROM notifications n
       JOIN places p ON p.id = n.place_id
       JOIN incidents i ON i.id = n.incident_id
      WHERE n.user_id = $1
      ORDER BY n.created_at DESC
      LIMIT 50`,
    [user.id],
  );
  return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
}

/** POST /api/notifications — mark all as read. */
export async function POST(req: NextRequest) {
  const bad = rejectCrossSite(req);
  if (bad) return bad;
  const user = await currentUser();
  if (!user) return unauthorized();
  await query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [user.id]);
  return NextResponse.json({ ok: true });
}
