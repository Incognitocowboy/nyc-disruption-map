/**
 * The static subway timetable, held in memory by the worker so live trip
 * updates can be compared against it.
 *
 * MTA real-time trip ids look like "078500_A..N55R": origin time in
 * hundredths of a minute after midnight, route, direction, shape. Static
 * trip ids embed the same thing after a service prefix:
 * "AFA26GEN-1038-Weekday-00_078500_A..N55R". Some real-time ids drop the
 * shape suffix ("078500_A..N"), so both forms are indexed.
 *
 * Source: the MTA's *supplemented* GTFS, which folds the next week's planned
 * service changes into the timetable. The base GTFS misses trains running
 * on work-day schedules, leaving many of them unmatched. Only services
 * active yesterday through tomorrow are kept in memory; the worker reloads
 * the file every few hours.
 */
import AdmZip from "adm-zip";
import { parse } from "csv-parse/sync";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export type StaticTrip = {
  tripId: string;
  serviceId: string;
  routeId: string;
  headsign: string;
  stops: string[];      // stop ids with direction suffix, e.g. A27N
  secs: number[];       // scheduled arrival, seconds after service-day midnight
};

export type Calendar = Map<string, { days: boolean[]; start: string; end: string }>; // days: Sun..Sat
export type CalendarDates = Map<string, Map<string, 1 | 2>>; // date -> service -> added(1)/removed(2)

export interface Schedule {
  byKey: Map<string, StaticTrip[]>;
  calendar: Calendar;
  calendarDates: CalendarDates;
  stationNames: Map<string, string>;
}

const ZIP = path.join(import.meta.dirname, "..", "..", ".cache", "gtfs", "gtfs_supplemented.zip");
const URL = "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_supplemented.zip";
export const SCHEDULE_MAX_AGE_MS = 6 * 3600_000;

/** New York calendar date (YYYYMMDD) `offsetDays` from `now`. */
export function nyDate(offsetDays = 0, now = Date.now()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(now + offsetDays * 864e5)).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}`;
}

/** "AFA26GEN-1038-Weekday-00_078500_A..N55R" -> "078500_A..N55R" */
export function staticKey(tripId: string): string {
  const i = tripId.indexOf("_");
  return i === -1 ? tripId : tripId.slice(i + 1);
}

/** "078500_A..N55R" -> "078500_A..N" (drops the shape suffix) */
export function shortKey(key: string): string {
  const m = key.match(/^(\d+_[^.]+\.+[NS])/);
  return m ? m[1] : key;
}

export function toSecs(hms: string): number {
  const [h, m, s] = hms.split(":").map(Number);
  return h * 3600 + m * 60 + (s || 0);
}

export function serviceActive(s: Pick<Schedule, "calendar" | "calendarDates">, serviceId: string, yyyymmdd: string): boolean {
  const ex = s.calendarDates.get(yyyymmdd)?.get(serviceId);
  if (ex === 1) return true;
  if (ex === 2) return false;
  const c = s.calendar.get(serviceId);
  if (!c || yyyymmdd < c.start || yyyymmdd > c.end) return false;
  const d = new Date(Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8)));
  return c.days[d.getUTCDay()];
}

/** Picks the static trip a real-time trip id refers to on a given service day. */
export function matchTrip(s: Schedule, rtTripId: string, startDate: string): StaticTrip | undefined {
  const cands = s.byKey.get(rtTripId) ?? s.byKey.get(shortKey(rtTripId)) ?? [];
  return cands.find((t) => serviceActive(s, t.serviceId, startDate));
}

/** Epoch seconds of local (New York) midnight for a GTFS service date. */
export function serviceDayStart(yyyymmdd: string): number {
  const utcMidnight = Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8));
  // New York offset at local noon that day avoids DST edge cases at midnight.
  const noon = new Date(utcMidnight + 12 * 3600_000);
  const off = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" })
    .formatToParts(noon).find((p) => p.type === "timeZoneName")?.value ?? "GMT-05:00";
  const m = off.match(/GMT([+-])(\d{2}):(\d{2})/)!;
  const mins = (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  return utcMidnight / 1000 - mins * 60;
}

export async function loadSchedule(): Promise<Schedule> {
  let buf: Buffer;
  try {
    const st = await stat(ZIP);
    if (Date.now() - st.mtimeMs > SCHEDULE_MAX_AGE_MS) throw new Error("stale");
    buf = await readFile(ZIP);
  } catch {
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`subway GTFS HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
    await mkdir(path.dirname(ZIP), { recursive: true });
    await writeFile(ZIP, buf);
  }
  const zip = new AdmZip(buf);
  const csv = (name: string) =>
    parse(zip.getEntry(name)!.getData(), { columns: true, skip_empty_lines: true, bom: true }) as Record<string, string>[];

  const calendar: Calendar = new Map();
  for (const c of csv("calendar.txt")) {
    calendar.set(c.service_id, {
      days: ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((d) => c[d] === "1"),
      start: c.start_date, end: c.end_date,
    });
  }
  const calendarDates: CalendarDates = new Map();
  for (const c of zip.getEntry("calendar_dates.txt") ? csv("calendar_dates.txt") : []) {
    const m = calendarDates.get(c.date) ?? new Map();
    m.set(c.service_id, Number(c.exception_type) as 1 | 2);
    calendarDates.set(c.date, m);
  }
  const stationNames = new Map<string, string>();
  for (const s of csv("stops.txt")) if (!s.parent_station) stationNames.set(s.stop_id, s.stop_name);

  // Keep only services that run yesterday (overnight trips), today or tomorrow.
  const days = [nyDate(-1), nyDate(0), nyDate(1)];
  const cal = { calendar, calendarDates };
  const active = new Set<string>();
  for (const id of calendar.keys()) if (days.some((d) => serviceActive(cal, id, d))) active.add(id);
  for (const m of calendarDates.values()) for (const id of m.keys()) if (days.some((d) => serviceActive(cal, id, d))) active.add(id);

  const trips = new Map<string, StaticTrip>();
  for (const t of csv("trips.txt")) {
    if (!active.has(t.service_id)) continue;
    trips.set(t.trip_id, { tripId: t.trip_id, serviceId: t.service_id, routeId: t.route_id, headsign: t.trip_headsign, stops: [], secs: [] });
  }
  // stop_times.txt is >100 MB with no quoted fields. Scan the buffer line
  // by line instead of building one giant string or parsing it as CSV.
  // Rows are grouped by trip in sequence order.
  const buf2 = zip.getEntry("stop_times.txt")!.getData();
  const firstNl = buf2.indexOf(10);
  const header = buf2.toString("utf8", 0, firstNl).trim().split(",");
  const iTrip = header.indexOf("trip_id"), iStop = header.indexOf("stop_id"), iArr = header.indexOf("arrival_time");
  let pos = firstNl + 1;
  while (pos < buf2.length) {
    let end = buf2.indexOf(10, pos);
    if (end === -1) end = buf2.length;
    const cols = buf2.toString("utf8", pos, end).replace(/\r$/, "").split(",");
    pos = end + 1;
    const trip = trips.get(cols[iTrip]);
    if (!trip || !cols[iArr]) continue;
    trip.stops.push(cols[iStop]);
    trip.secs.push(toSecs(cols[iArr]));
  }

  const byKey = new Map<string, StaticTrip[]>();
  for (const t of trips.values()) {
    const k = staticKey(t.tripId);
    for (const key of new Set([k, shortKey(k)])) {
      const arr = byKey.get(key) ?? [];
      arr.push(t);
      byKey.set(key, arr);
    }
  }
  return { byKey, calendar, calendarDates, stationNames };
}
