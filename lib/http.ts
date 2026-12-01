import { NextRequest, NextResponse } from "next/server";

/**
 * Guards state-changing requests made with the session cookie: the request
 * must come from this site's own pages (Origin matches Host) and carry JSON,
 * which a cross-site form can't send without a CORS preflight.
 */
export function rejectCrossSite(req: NextRequest): NextResponse | null {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (origin && host && new URL(origin).host !== host) {
    return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
  }
  const ct = req.headers.get("content-type") ?? "";
  if (req.method !== "DELETE" && req.method !== "GET" && !ct.includes("application/json")) {
    return NextResponse.json({ error: "Send JSON" }, { status: 415 });
  }
  return null;
}

export function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

export const unauthorized = () => NextResponse.json({ error: "Sign in first" }, { status: 401 });
