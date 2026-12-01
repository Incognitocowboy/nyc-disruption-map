import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { rejectCrossSite, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

const Sub = z.object({
  endpoint: z.string().url().startsWith("https://").max(1000),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});

/** POST /api/push/subscribe — register this browser for push. DELETE removes it. */
export async function POST(req: NextRequest) {
  const bad = rejectCrossSite(req);
  if (bad) return bad;
  const user = await currentUser();
  if (!user) return unauthorized();
  const parsed = Sub.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  const s = parsed.data;
  await query(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = $2, p256dh = $3, auth = $4`,
    [s.endpoint, user.id, s.keys.p256dh, s.keys.auth],
  );
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const bad = rejectCrossSite(req);
  if (bad) return bad;
  const user = await currentUser();
  if (!user) return unauthorized();
  const endpoint = req.nextUrl.searchParams.get("endpoint");
  if (endpoint) await query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2", [endpoint, user.id]);
  return NextResponse.json({ ok: true });
}
