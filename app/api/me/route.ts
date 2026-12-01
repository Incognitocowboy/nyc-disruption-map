import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { pushConfigured } from "@/lib/push";

export const dynamic = "force-dynamic";

/** GET /api/me — who's signed in, unread alert count, and the push public key. */
export async function GET() {
  const user = await currentUser();
  let unread = 0;
  if (user) {
    const [r] = await query<{ n: number }>(
      "SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [user.id]);
    unread = r.n;
  }
  return NextResponse.json(
    { user: user ? { email: user.email } : null, unread,
      vapidPublicKey: pushConfigured() ? process.env.VAPID_PUBLIC_KEY : null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
