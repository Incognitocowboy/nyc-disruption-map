import { NextRequest, NextResponse } from "next/server";
import { consumeLoginToken, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** GET /api/auth/verify?token=… — the link in the email. Starts a session and returns to the map. */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const result = token ? await consumeLoginToken(token) : null;
  const dest = new URL("/", req.nextUrl.origin);
  if (!result) {
    dest.searchParams.set("signin", "expired");
    return NextResponse.redirect(dest);
  }
  dest.searchParams.set("signin", "ok");
  const res = NextResponse.redirect(dest);
  res.cookies.set(SESSION_COOKIE, result.sessionToken, sessionCookieOptions);
  return res;
}
