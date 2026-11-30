/**
 * National Weather Service active alerts for the five boroughs' forecast
 * zones. Alerts often arrive without geometry and only name the zones, so
 * zone polygons are fetched once and used as the fallback shape.
 */
import type { NormalizedIncident, SourceAdapter } from "../../lib/types";

export const NYC_ZONES = ["NYZ072", "NYZ073", "NYZ074", "NYZ075", "NYZ176", "NYZ178"];
const API = "https://api.weather.gov";
const zoneCache = new Map<string, GeoJSON.Geometry>();

function headers() {
  return {
    "User-Agent": process.env.NWS_USER_AGENT || "nyc-outage-map (dev)",
    Accept: "application/geo+json",
  };
}

async function zoneGeometry(id: string): Promise<GeoJSON.Geometry | null> {
  if (zoneCache.has(id)) return zoneCache.get(id)!;
  const res = await fetch(`${API}/zones/forecast/${id}`, { headers: headers(), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return null;
  const g = ((await res.json()) as { geometry: GeoJSON.Geometry | null }).geometry;
  if (g) zoneCache.set(id, g);
  return g;
}

type NwsFeature = {
  id: string;
  geometry: GeoJSON.Geometry | null;
  properties: {
    event: string; headline?: string; description?: string; severity?: string;
    onset?: string; effective?: string; sent?: string; affectedZones?: string[];
  };
};

const SEV: Record<string, 1 | 2 | 3> = { Extreme: 3, Severe: 3, Moderate: 2, Minor: 1 };

export function normalizeNws(features: NwsFeature[], zoneShapes: Map<string, GeoJSON.Geometry>): NormalizedIncident[] {
  return features.map((f) => {
    const p = f.properties;
    const zones = (p.affectedZones ?? []).map((u) => u.split("/").pop()!).filter((z) => zoneShapes.has(z));
    let geometry: GeoJSON.Geometry | null = f.geometry;
    if (!geometry && zones.length) {
      geometry = { type: "GeometryCollection", geometries: zones.map((z) => zoneShapes.get(z)!) };
    }
    return {
      source: "nws",
      externalId: f.id,
      category: "weather",
      severity: SEV[p.severity ?? ""] ?? 1,
      title: p.headline || p.event,
      description: p.description?.slice(0, 2000) ?? null,
      startedAt: new Date(p.onset || p.effective || p.sent || Date.now()),
      updatedAt: p.sent ? new Date(p.sent) : undefined,
      location: geometry ? { kind: "geojson", geometry } : { kind: "none" },
      raw: { event: p.event, severity: p.severity, zones },
    } satisfies NormalizedIncident;
  });
}

export const nwsAdapter: SourceAdapter = {
  id: "nws",
  label: "National Weather Service alerts",
  intervalMs: 5 * 60_000,
  fullSnapshot: true,
  async fetch() {
    const res = await fetch(`${API}/alerts/active?zone=${NYC_ZONES.join(",")}`, {
      headers: headers(), signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`NWS HTTP ${res.status}`);
    const { features } = (await res.json()) as { features: NwsFeature[] };
    for (const z of NYC_ZONES) await zoneGeometry(z);
    return normalizeNws(features, zoneCache);
  },
};
