import { NextRequest, NextResponse } from "next/server";
import { createLoginToken, normalizeEmail, sendLoginLink } from "@/lib/auth";
import { clientIp, rejectCrossSite } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** POST /api/auth/request { email } — emails a one-time sign-in link. */
export async function POST(req: NextRequest) {
  const bad = rejectCrossSite(req);
  if (bad) return bad;
  const body = (await req.json().catch(() => null)) as { email?: string } | null;
  const email = normalizeEmail(body?.email ?? "");
  if (!email) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  if (!rateLimit(`login:${clientIp(req)}`, 5, 15 * 60_000) || !rateLimit(`login:${email}`, 3, 15 * 60_000)) {
    return NextResponse.json({ error: "Too many sign-in requests. Try again in 15 minutes." }, { status: 429 });
  }
  const token = await createLoginToken(email);
  const url = `${req.nextUrl.origin}/api/auth/verify?token=${encodeURIComponent(token)}`;
  try {
    const { devLink } = await sendLoginLink(email, url);
    return NextResponse.json({ ok: true, devLink });
  } catch (e) {
    console.error("[auth]", e);
    return NextResponse.json({ error: "Couldn't send the email. Try again shortly." }, { status: 502 });
  }
}
