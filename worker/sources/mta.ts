/**
 * MTA service alerts, all modes, from the GTFS-realtime protobuf feed.
 * No API key is required. MTA extends the standard Alert message with a
 * "mercury" extension (alert_type, created/updated times); the JSON variant
 * of the same feed exposes it, so we read that one.
 */
import type { NormalizedIncident, SourceAdapter } from "../../lib/types";

export const MTA_ALERTS_URL =
  "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fall-alerts.json";

type Translation = { text: string; language?: string };
type MtaEntity = {
  id: string;
  alert: {
    active_period?: { start?: number; end?: number }[];
    informed_entity?: { agency_id?: string; route_id?: string; stop_id?: string }[];
    header_text?: { translation?: Translation[] };
    description_text?: { translation?: Translation[] };
    "transit_realtime.mercury_alert"?: { alert_type?: string; created_at?: number; updated_at?: number };
  };
};
export type MtaFeed = { header: { timestamp: number }; entity: MtaEntity[] };

const SEVERE = /suspend|no service/i;
const MINOR = /boarding change|extra service|station notice|special notice|schedule|extra transfer|elevator|escalator/i;

function english(t?: { translation?: Translation[] }): string | null {
  const tr = t?.translation ?? [];
  return (tr.find((x) => x.language === "en") ?? tr.find((x) => !x.language))?.text?.trim() || null;
}

/** An alert counts as active now if any active_period contains `now` (or it has none). */
export function isActiveAt(periods: { start?: number; end?: number }[] | undefined, nowSec: number): boolean {
  if (!periods?.length) return true;
  return periods.some((p) => (p.start ?? 0) <= nowSec && (p.end == null || p.end === 0 || nowSec < p.end));
}

export function severityFor(alertType: string | undefined): 1 | 2 | 3 {
  if (!alertType) return 2;
  if (SEVERE.test(alertType)) return 3;
  if (MINOR.test(alertType)) return 1;
  return 2;
}

export function normalizeMtaFeed(feed: MtaFeed, now = new Date()): NormalizedIncident[] {
  const nowSec = Math.floor(now.getTime() / 1000);
  const out: NormalizedIncident[] = [];
  for (const e of feed.entity ?? []) {
    const a = e.alert;
    if (!a || !isActiveAt(a.active_period, nowSec)) continue;
    const merc = a["transit_realtime.mercury_alert"] ?? {};
    const ents = a.informed_entity ?? [];
    const stops = ents
      .filter((x) => x.stop_id && x.agency_id)
      .map((x) => ({ agency: x.agency_id!, stopId: x.stop_id! }));
    const routes = ents
      .filter((x) => x.route_id && x.agency_id)
      .map((x) => ({ agency: x.agency_id!, routeId: x.route_id! }));
    const uniq = <T,>(xs: T[], k: (x: T) => string) => [...new Map(xs.map((x) => [k(x), x])).values()];
    const title = english(a.header_text) ?? merc.alert_type ?? "Service change";
    const start = Math.min(...(a.active_period ?? []).map((p) => p.start ?? nowSec), merc.created_at ?? nowSec);
    out.push({
      source: "mta",
      externalId: e.id,
      category: "transit",
      severity: severityFor(merc.alert_type),
      title: title.length > 240 ? title.slice(0, 237) + "…" : title,
      description: english(a.description_text),
      startedAt: new Date(start * 1000),
      updatedAt: merc.updated_at ? new Date(merc.updated_at * 1000) : undefined,
      routes: uniq(routes, (r) => r.routeId).map((r) => r.routeId),
      location: {
        kind: "transit",
        stops: uniq(stops, (s) => s.agency + "|" + s.stopId),
        routes: uniq(routes, (r) => r.agency + "|" + r.routeId),
      },
      // Agencies matter: Metro-North and LIRR reuse route ids like "3" and "5".
      raw: { alert_type: merc.alert_type ?? null, active_period: a.active_period ?? [],
             agencies: [...new Set(ents.map((x) => x.agency_id).filter(Boolean))] },
    });
  }
  return out;
}

export const mtaAdapter: SourceAdapter = {
  id: "mta",
  label: "MTA service alerts (GTFS-realtime)",
  intervalMs: 60_000,
  fullSnapshot: true,
  async fetch() {
    const res = await fetch(MTA_ALERTS_URL, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`MTA alerts HTTP ${res.status}`);
    return normalizeMtaFeed((await res.json()) as MtaFeed);
  },
};
