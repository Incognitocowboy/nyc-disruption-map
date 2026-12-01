import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "@/lib/http";
import { inNyc } from "@/lib/geo";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * GET /api/geocode?q=… — address autocomplete through NYC Planning Labs'
 * GeoSearch (the city's own address database; free, no key). Proxied so
 * the browser talks to one origin and results are limited to the city.
 */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 3) return NextResponse.json({ results: [] });
  if (!rateLimit(`geocode:${clientIp(req)}`, 60, 60_000)) return NextResponse.json({ error: "Slow down." }, { status: 429 });
  const res = await fetch(`https://geosearch.planninglabs.nyc/v2/autocomplete?text=${encodeURIComponent(q.slice(0, 120))}`,
    { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!res?.ok) return NextResponse.json({ error: "Address search is unavailable right now." }, { status: 502 });
  const data = (await res.json()) as { features: { geometry: { coordinates: [number, number] }; properties: { label: string } }[] };
  const results = data.features
    .map((f) => ({ label: f.properties.label, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }))
    .filter((r) => inNyc(r.lng, r.lat))
    .slice(0, 6);
  return NextResponse.json({ results });
}
