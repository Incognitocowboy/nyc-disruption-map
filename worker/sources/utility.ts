/**
 * Electric utility outages.
 *
 * Con Edison does not publish a documented outage API; its public map is
 * fed by internal endpoints whose terms are unclear. So this adapter takes
 * a neutral shape (below) and ships with a fixture. To go live, write a
 * fetcher that returns UtilityOutage[] from a feed you're allowed to use
 * (a utility's licensed data, a state PSC feed, or a commercial aggregator)
 * and switch UTILITY_SOURCE away from "fixture".
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { NormalizedIncident, SourceAdapter } from "../../lib/types";

export type UtilityOutage = {
  id: string;
  utility: string;
  customersOut: number;
  cause?: string;
  startedAt: string;
  estimatedRestoration?: string;
  /** A point, or an outage area polygon. */
  geometry: GeoJSON.Point | GeoJSON.Polygon | GeoJSON.MultiPolygon;
};

export function normalizeUtility(rows: UtilityOutage[], demo: boolean): NormalizedIncident[] {
  return rows.map((o) => ({
    source: "utility",
    externalId: `${o.utility}:${o.id}`,
    category: "power",
    severity: o.customersOut >= 500 ? 3 : o.customersOut >= 50 ? 2 : 1,
    title: `${demo ? "[Demo] " : ""}${o.utility} outage · ${o.customersOut.toLocaleString("en-US")} customers`,
    description: [
      o.cause && `Cause: ${o.cause}`,
      o.estimatedRestoration && `Estimated restoration: ${new Date(o.estimatedRestoration).toLocaleString("en-US", { timeZone: "America/New_York" })}`,
      demo && "Fixture data for development, not a real outage.",
    ].filter(Boolean).join(". ") || null,
    startedAt: new Date(o.startedAt),
    affectedCount: o.customersOut,
    location: { kind: "geojson", geometry: o.geometry },
    raw: o,
  }));
}

export const utilityAdapter: SourceAdapter = {
  id: "utility",
  label: "Electric utility outages",
  intervalMs: 5 * 60_000,
  fullSnapshot: true,
  async fetch() {
    const mode = process.env.UTILITY_SOURCE ?? "fixture";
    if (mode === "off") return [];
    if (mode !== "fixture") throw new Error(`UTILITY_SOURCE=${mode} has no fetcher yet; see worker/sources/utility.ts`);
    const file = path.join(import.meta.dirname, "..", "..", "test", "fixtures", "utility-outages.json");
    const rows = JSON.parse(await readFile(file, "utf8")) as UtilityOutage[];
    // Keep fixture outages "fresh" so they read as ongoing in dev.
    const shifted = rows.map((r, i) => ({ ...r, startedAt: new Date(Date.now() - (i + 1) * 47 * 60_000).toISOString() }));
    return normalizeUtility(shifted, true);
  },
};
