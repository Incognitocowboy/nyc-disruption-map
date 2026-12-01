/**
 * Electric outages from ODIN, the Department of Energy / Oak Ridge National
 * Laboratory "Outage Data Initiative Nationwide". Participating utilities
 * push standardized outage data; the public endpoint needs no key.
 *
 *   GET https://odin.ornl.gov/odi/map   -> current outage areas with
 *     metersOut / metersServed per utility and area (state, county, ZIP…)
 *
 * Coverage caveat (checked 2026-11-30): Con Edison and PSEG Long Island do
 * not participate, so this usually reports nothing inside the five
 * boroughs. The adapter is live so NYC data appears as soon as they join;
 * the UI's source panel says when the feed is returning no NYC rows.
 */
import type { NormalizedIncident, SourceAdapter } from "../../lib/types";

export const ODIN_MAP_URL = "https://odin.ornl.gov/odi/map";
/** Bronx, Kings, New York, Queens, Richmond */
export const NYC_COUNTY_FIPS = ["36005", "36047", "36061", "36081", "36085"];
const NYC_BBOX = { minX: -74.27, minY: 40.48, maxX: -73.68, maxY: 40.93 };

type OdinOutage = {
  utilityId?: string | null; utilityName?: string | null; state?: string | null; county?: string | null;
  zip?: string | null; metersOut?: number | null; metersServed?: number | null;
  envelope?: { minX: number; minY: number; maxX: number; maxY: number } | null;
};
export type OdinArea = {
  id: string; outageType?: string | null; countyName?: string | null; zipCode?: string | null;
  feature?: GeoJSON.Geometry | null; metersOut?: number | null; precisionLabel?: string | null;
  outages?: OdinOutage[] | null;
};

function touchesNyc(a: OdinArea): boolean {
  const ids = [a.id, ...(a.outages ?? []).map((o) => `${o.state ?? ""}${o.county ?? ""}`)];
  if (ids.some((id) => NYC_COUNTY_FIPS.includes(id))) return true;
  if (a.outageType === "STATE") return false; // a whole-state summary isn't a NYC location
  return (a.outages ?? []).some((o) => o.envelope &&
    o.envelope.minX <= NYC_BBOX.maxX && o.envelope.maxX >= NYC_BBOX.minX &&
    o.envelope.minY <= NYC_BBOX.maxY && o.envelope.maxY >= NYC_BBOX.minY);
}

export function normalizeOdin(areas: OdinArea[]): NormalizedIncident[] {
  const out: NormalizedIncident[] = [];
  for (const a of areas) {
    if (!touchesNyc(a) || !a.feature) continue;
    const byUtility = new Map<string, { out: number; served: number }>();
    for (const o of a.outages ?? []) {
      const k = o.utilityName ?? "Utility";
      const u = byUtility.get(k) ?? { out: 0, served: 0 };
      u.out += o.metersOut ?? 0;
      u.served += o.metersServed ?? 0;
      byUtility.set(k, u);
    }
    for (const [utility, u] of byUtility) {
      if (u.out <= 0) continue;
      const where = a.countyName ?? a.zipCode ?? a.precisionLabel ?? "area";
      out.push({
        source: "odin",
        externalId: `${a.outageType ?? "AREA"}:${a.id}:${utility}`,
        category: "power",
        severity: u.out >= 500 ? 3 : u.out >= 50 ? 2 : 1,
        title: `${utility} · ${u.out.toLocaleString("en-US")} customers out (${where})`,
        description: u.served ? `${((100 * u.out) / u.served).toFixed(1)}% of ${u.served.toLocaleString("en-US")} customers served in this area. Reported via DOE ODIN.` : "Reported via DOE ODIN.",
        startedAt: new Date(),
        affectedCount: u.out,
        location: { kind: "geojson", geometry: a.feature },
        raw: { id: a.id, outageType: a.outageType, utility },
      });
    }
  }
  return out;
}

export const odinAdapter: SourceAdapter = {
  id: "odin",
  label: "DOE ODIN utility outages",
  intervalMs: 10 * 60_000,
  fullSnapshot: true,
  async fetch() {
    const res = await fetch(ODIN_MAP_URL, { signal: AbortSignal.timeout(30_000), headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`ODIN HTTP ${res.status}`);
    return normalizeOdin((await res.json()) as OdinArea[]);
  },
};
