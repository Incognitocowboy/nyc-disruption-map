import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { clientIp, rejectCrossSite, unauthorized } from "@/lib/http";
import { sendPush } from "@/lib/push";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** POST /api/push/test — sends a test notification to your devices. */
export async function POST(req: NextRequest) {
  const bad = rejectCrossSite(req);
  if (bad) return bad;
  const user = await currentUser();
  if (!user) return unauthorized();
  if (!rateLimit(`pushtest:${clientIp(req)}`, 5, 60_000)) return NextResponse.json({ error: "Slow down." }, { status: 429 });
  const subs = await query<{ endpoint: string; p256dh: string; auth: string }>(
    "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1", [user.id]);
  let sent = 0;
  for (const s of subs) {
    const r = await sendPush(s, { title: "NYC Disruption Map", body: "Notifications are working on this device.", url: "/" });
    if (r === "ok") sent++;
    if (r === "gone") await query("DELETE FROM push_subscriptions WHERE endpoint = $1", [s.endpoint]);
  }
  return NextResponse.json({ devices: subs.length, sent });
}
