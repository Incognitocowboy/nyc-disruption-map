/**
 * NYC 311 service requests (Socrata dataset erm2-nwe9) that signal a
 * service disruption: building-wide heat/hot water loss, power outages,
 * no water, street lights and traffic signals out.
 *
 * Many neighbors file the same complaint about one building or corner, so
 * open requests are rolled up by (type, descriptor, address) into one
 * incident whose affected_count is the number of requests.
 */
import type { Category, NormalizedIncident, SourceAdapter } from "../../lib/types";

const DATASET = "https://data.cityofnewyork.us/resource/erm2-nwe9.json";
const LOOKBACK_HOURS = 48;

type Rule = { type: string; descriptor?: RegExp; category: Category; severity: 1 | 2 | 3; label: string };

export const RULES: Rule[] = [
  { type: "HEAT/HOT WATER", descriptor: /^ENTIRE BUILDING$/i, category: "heat", severity: 2, label: "No heat or hot water (whole building)" },
  { type: "Non-Residential Heat", category: "heat", severity: 2, label: "No heat (non-residential)" },
  { type: "ELECTRIC", descriptor: /POWER OUTAGE/i, category: "power", severity: 3, label: "Power outage" },
  { type: "ELECTRIC", descriptor: /NO LIGHTING/i, category: "power", severity: 2, label: "No lighting in building" },
  { type: "Overgrown Tree/Branches", descriptor: /power lines/i, category: "power", severity: 2, label: "Branches on power lines" },
  { type: "Water Maintenance", descriptor: /no water/i, category: "water", severity: 3, label: "No water" },
  { type: "Water System", descriptor: /no water|low water pressure|water main/i, category: "water", severity: 2, label: "Water service problem" },
  { type: "Street Light Condition", descriptor: /out|dayburning|cycling|dim/i, category: "streetlight", severity: 1, label: "Street light out" },
  { type: "Traffic Signal Condition", category: "traffic_signal", severity: 2, label: "Traffic signal problem" },
];

export type Sr = {
  unique_key: string;
  created_date: string;
  complaint_type: string;
  descriptor?: string;
  incident_address?: string;
  intersection_street_1?: string;
  intersection_street_2?: string;
  borough?: string;
  status?: string;
  latitude?: string;
  longitude?: string;
};

export function ruleFor(sr: Pick<Sr, "complaint_type" | "descriptor">): Rule | undefined {
  return RULES.find((r) => r.type === sr.complaint_type && (!r.descriptor || r.descriptor.test(sr.descriptor ?? "")));
}

function place(sr: Sr): string {
  if (sr.incident_address) return titleCase(sr.incident_address);
  if (sr.intersection_street_1 && sr.intersection_street_2)
    return `${titleCase(sr.intersection_street_1)} & ${titleCase(sr.intersection_street_2)}`;
  return sr.borough ? titleCase(sr.borough) : "Unknown location";
}
const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** Socrata stores NYC local time without an offset; it parses as Eastern. */
export function parseSocrataDate(s: string): Date {
  const local = new Date(s + "Z"); // treat digits as UTC, then shift by NY offset
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" });
  const off = fmt.formatToParts(local).find((p) => p.type === "timeZoneName")?.value ?? "GMT-05:00";
  const m = off.match(/GMT([+-])(\d{2}):(\d{2})/);
  const mins = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : -300;
  return new Date(local.getTime() - mins * 60_000);
}

export function normalize311(rows: Sr[]): NormalizedIncident[] {
  const groups = new Map<string, { rule: Rule; rows: Sr[] }>();
  for (const sr of rows) {
    if (!sr.latitude || !sr.longitude) continue;
    const rule = ruleFor(sr);
    if (!rule) continue;
    const key = `${rule.category}|${rule.label}|${place(sr).toUpperCase()}`;
    const g = groups.get(key) ?? { rule, rows: [] };
    g.rows.push(sr);
    groups.set(key, g);
  }
  const out: NormalizedIncident[] = [];
  for (const [key, { rule, rows: g }] of groups) {
    const lon = g.reduce((s, r) => s + Number(r.longitude), 0) / g.length;
    const lat = g.reduce((s, r) => s + Number(r.latitude), 0) / g.length;
    const dates = g.map((r) => parseSocrataDate(r.created_date).getTime());
    out.push({
      source: "nyc311",
      externalId: key,
      category: rule.category,
      // Many independent requests about one spot raises severity one step.
      severity: (g.length >= 5 ? Math.min(3, rule.severity + 1) : rule.severity) as 1 | 2 | 3,
      title: `${rule.label} · ${place(g[0])}`,
      description: `${g.length} open 311 request${g.length > 1 ? "s" : ""}` +
        (g[0].borough ? ` in ${titleCase(g[0].borough)}` : "") +
        (g[0].descriptor ? ` (${g[0].descriptor})` : ""),
      startedAt: new Date(Math.min(...dates)),
      updatedAt: new Date(Math.max(...dates)),
      affectedCount: g.length,
      location: { kind: "geojson", geometry: { type: "Point", coordinates: [lon, lat] } },
      raw: { unique_keys: g.map((r) => r.unique_key).slice(0, 50) },
    });
  }
  return out;
}

function nyLocalIso(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

export const nyc311Adapter: SourceAdapter = {
  id: "nyc311",
  label: "NYC 311 service requests",
  intervalMs: 5 * 60_000,
  fullSnapshot: true,
  async fetch() {
    const since = nyLocalIso(new Date(Date.now() - LOOKBACK_HOURS * 3600_000));
    const types = [...new Set(RULES.map((r) => `'${r.type.replace(/'/g, "''")}'`))].join(",");
    const params = new URLSearchParams({
      $select: "unique_key,created_date,complaint_type,descriptor,incident_address,intersection_street_1,intersection_street_2,borough,status,latitude,longitude",
      $where: `created_date > '${since}' AND status != 'Closed' AND latitude IS NOT NULL AND complaint_type in (${types})`,
      $order: "created_date DESC",
      $limit: "10000",
    });
    const headers: Record<string, string> = {};
    if (process.env.NYC_OPEN_DATA_APP_TOKEN) headers["X-App-Token"] = process.env.NYC_OPEN_DATA_APP_TOKEN;
    const res = await fetch(`${DATASET}?${params}`, { headers, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`311 HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return normalize311((await res.json()) as Sr[]);
  },
};
