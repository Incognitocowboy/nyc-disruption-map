/**
 * Live subway delays from the MTA's GTFS-realtime trip-update feeds
 * (protobuf, no key). MTA predictions carry arrival times but no delay
 * field, so each train is matched to its scheduled trip and its delay is
 * the predicted minus the scheduled arrival at its next stop.
 *
 * Produces three things each minute:
 *  - subway_arrivals: next-hour predictions per station, with delays
 *  - line_status: trains running, median / p90 delay, late trains per line
 *  - incidents: a "running late" incident for lines that are clearly behind
 */
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import type pg from "pg";
import type { NormalizedIncident, SourceAdapter } from "../../lib/types";
import { loadSchedule, matchTrip, SCHEDULE_MAX_AGE_MS, serviceDayStart, type Schedule } from "../subway/schedule";

const { transit_realtime } = GtfsRealtimeBindings;
const BASE = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/";
export const SUBWAY_FEEDS = ["nyct%2Fgtfs", "nyct%2Fgtfs-ace", "nyct%2Fgtfs-bdfm", "nyct%2Fgtfs-g",
  "nyct%2Fgtfs-jz", "nyct%2Fgtfs-nqrw", "nyct%2Fgtfs-l", "nyct%2Fgtfs-si"];

const LATE_S = 300;            // a train is "late" at 5+ minutes
const INCIDENT_MEDIAN_S = 240; // a line is flagged when its median train is 4+ minutes behind
const HORIZON_S = 3600;        // keep predictions for the next hour

export type RtStopUpdate = { stopId: string; arrival: number };
export type RtTrip = { tripId: string; routeId: string; startDate: string; updates: RtStopUpdate[] };

export type Arrival = { stationId: string; routeId: string; direction: "N" | "S"; tripKey: string;
  headsign: string | null; arrivalAt: number; delayS: number | null };
export type LineStatus = { routeId: string; trains: number; matched: number; medianDelayS: number | null;
  p90DelayS: number | null; lateTrains: number };

function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

export function decodeFeed(buf: Uint8Array): RtTrip[] {
  const msg = transit_realtime.FeedMessage.decode(buf);
  const out: RtTrip[] = [];
  for (const e of msg.entity) {
    const tu = e.tripUpdate;
    if (!tu?.trip?.tripId || !tu.trip.routeId) continue;
    out.push({
      tripId: tu.trip.tripId,
      routeId: tu.trip.routeId,
      startDate: tu.trip.startDate ?? "",
      updates: (tu.stopTimeUpdate ?? [])
        .map((s) => ({ stopId: s.stopId ?? "", arrival: Number(s.arrival?.time ?? s.departure?.time ?? 0) }))
        .filter((s) => s.stopId && s.arrival > 0),
    });
  }
  return out;
}

/** Pure: real-time trips + timetable -> arrivals, per-line status, incidents. */
export function computeSubway(trips: RtTrip[], schedule: Schedule | null, nowSec: number) {
  const arrivals: Arrival[] = [];
  const byRoute = new Map<string, { trains: number; delays: number[] }>();

  for (const t of trips) {
    const future = t.updates.filter((u) => u.arrival >= nowSec - 30 && u.arrival <= nowSec + HORIZON_S);
    if (!future.length) continue;
    const st = schedule ? matchTrip(schedule, t.tripId, t.startDate) : undefined;
    const day = t.startDate ? serviceDayStart(t.startDate) : 0;
    const delayAt = (stopId: string, arrival: number): number | null => {
      if (!st || !day) return null;
      const i = st.stops.indexOf(stopId);
      return i === -1 ? null : arrival - (day + st.secs[i]);
    };

    const r = byRoute.get(t.routeId) ?? { trains: 0, delays: [] };
    r.trains++;
    // The train's delay is its delay at the next stop it will reach. Trains
    // still waiting at their first stop just echo the timetable, so they
    // count as running but not toward the delay figures.
    const next = future[0];
    const departed = !!st && st.stops.indexOf(next.stopId) > 0;
    const d = departed ? delayAt(next.stopId, next.arrival) : null;
    // Ignore absurd matches (wrong service day, re-used trip ids).
    if (d != null && Math.abs(d) < 2 * 3600) r.delays.push(d);
    byRoute.set(t.routeId, r);

    for (const u of future) {
      const dir = u.stopId.slice(-1);
      if (dir !== "N" && dir !== "S") continue;
      const ud = delayAt(u.stopId, u.arrival);
      arrivals.push({
        stationId: u.stopId.slice(0, -1),
        routeId: t.routeId,
        direction: dir,
        tripKey: t.tripId,
        headsign: st?.headsign ?? null,
        arrivalAt: u.arrival,
        delayS: ud != null && Math.abs(ud) < 2 * 3600 ? ud : null,
      });
    }
  }

  const lines: LineStatus[] = [];
  const incidents: NormalizedIncident[] = [];
  for (const [routeId, r] of byRoute) {
    const sorted = [...r.delays].sort((a, b) => a - b);
    const median = quantile(sorted, 0.5);
    const p90 = quantile(sorted, 0.9);
    const late = sorted.filter((d) => d >= LATE_S).length;
    lines.push({ routeId, trains: r.trains, matched: sorted.length, medianDelayS: median, p90DelayS: p90, lateTrains: late });

    if (sorted.length >= 3 && late >= 2 && median != null && median >= INCIDENT_MEDIAN_S) {
      const mins = Math.round(median / 60);
      incidents.push({
        source: "mta_rt",
        externalId: `late:${routeId}`,
        category: "transit",
        severity: median >= 600 ? 3 : 2,
        title: `${routeId} trains running about ${mins} min late`,
        description: `${late} of ${sorted.length} ${routeId} trains are 5+ minutes behind schedule; ` +
          `the slowest 10% are ${Math.round((p90 ?? median) / 60)}+ min late. Measured from live train predictions.`,
        startedAt: new Date(nowSec * 1000),
        routes: [routeId],
        location: { kind: "transit", stops: [], routes: [{ agency: "MTASBWY", routeId }] },
        raw: { median, p90, late, matched: sorted.length, trains: r.trains },
      });
    }
  }
  // De-duplicate arrivals that appear in two feeds.
  const uniq = new Map(arrivals.map((a) => [`${a.stationId}|${a.tripKey}|${a.direction}`, a]));
  return { arrivals: [...uniq.values()], lines, incidents };
}

let schedule: Schedule | null = null;
let scheduleLoadedAt = 0;
let scheduleLoading: Promise<Schedule> | null = null;
let pending: { arrivals: Arrival[]; lines: LineStatus[] } | null = null;

/**
 * The timetable, loaded on first use and refreshed in the background every
 * few hours (planned work changes it). Delays keep using the old copy while
 * a new one loads.
 */
async function getSchedule(): Promise<Schedule | null> {
  const stale = Date.now() - scheduleLoadedAt > SCHEDULE_MAX_AGE_MS;
  if (schedule && !stale) return schedule;
  scheduleLoading ??= loadSchedule()
    .then((s) => { schedule = s; scheduleLoadedAt = Date.now(); return s; })
    .catch((e) => { console.error("[mta_rt] schedule load failed:", e.message); return schedule as Schedule; })
    .finally(() => { scheduleLoading = null; });
  return schedule ?? scheduleLoading;
}

export const mtaRtAdapter: SourceAdapter & { persist(client: pg.PoolClient): Promise<void> } = {
  id: "mta_rt",
  label: "Subway trip updates (GTFS-realtime)",
  intervalMs: 60_000,
  fullSnapshot: true,
  async fetch() {
    const sched = await getSchedule();
    const results = await Promise.allSettled(SUBWAY_FEEDS.map(async (f) => {
      const res = await fetch(BASE + f, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`${decodeURIComponent(f)} HTTP ${res.status}`);
      return decodeFeed(new Uint8Array(await res.arrayBuffer()));
    }));
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length === results.length) throw new Error("all subway feeds failed");
    const trips = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    const out = computeSubway(trips, sched, Math.floor(Date.now() / 1000));
    pending = { arrivals: out.arrivals, lines: out.lines };
    return out.incidents;
  },
  async persist(client) {
    if (!pending) return;
    const { arrivals, lines } = pending;
    pending = null;
    await client.query("BEGIN");
    try {
      await client.query("TRUNCATE subway_arrivals");
      for (let i = 0; i < arrivals.length; i += 5000) {
        const a = arrivals.slice(i, i + 5000);
        await client.query(
          `INSERT INTO subway_arrivals (station_id, route_id, direction, trip_key, headsign, arrival_at, delay_s)
           SELECT s, r, d, k, h, to_timestamp(t), dl
             FROM unnest($1::text[], $2::text[], $3::char(1)[], $4::text[], $5::text[],
                         $6::float8[], $7::int[]) AS x(s, r, d, k, h, t, dl)
           ON CONFLICT DO NOTHING`,
          [a.map((x) => x.stationId), a.map((x) => x.routeId), a.map((x) => x.direction), a.map((x) => x.tripKey),
           a.map((x) => x.headsign), a.map((x) => x.arrivalAt), a.map((x) => x.delayS)],
        );
      }
      await client.query("DELETE FROM line_status");
      if (lines.length) {
        await client.query(
          `INSERT INTO line_status (route_id, trains, matched, median_delay_s, p90_delay_s, late_trains)
           SELECT * FROM unnest($1::text[], $2::int[], $3::int[], $4::int[], $5::int[], $6::int[])`,
          [lines.map((l) => l.routeId), lines.map((l) => l.trains), lines.map((l) => l.matched),
           lines.map((l) => l.medianDelayS), lines.map((l) => l.p90DelayS), lines.map((l) => l.lateTrains)],
        );
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  },
};
