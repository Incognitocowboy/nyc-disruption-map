import { NextRequest, NextResponse } from "next/server";
import { endSession, SESSION_COOKIE } from "@/lib/auth";
import { rejectCrossSite } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/auth/logout — ends this device's session. */
export async function POST(req: NextRequest) {
  const bad = rejectCrossSite(req);
  if (bad) return bad;
  await endSession(req.cookies.get(SESSION_COOKIE)?.value);
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
