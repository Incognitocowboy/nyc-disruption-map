import { describe, expect, it } from "vitest";
import { computeSubway, type RtTrip } from "../worker/sources/mta-rt";
import { matchTrip, serviceDayStart, shortKey, staticKey, type Schedule, type StaticTrip } from "../worker/subway/schedule";

const DATE = "20261130"; // a Monday
const DAY0 = serviceDayStart(DATE);

function trip(id: string, route: string, stops: [string, string][]): StaticTrip {
  const toS = (hms: string) => hms.split(":").map(Number).reduce((a, v, i) => a + v * [3600, 60, 1][i], 0);
  return { tripId: id, serviceId: "Weekday", routeId: route, headsign: "Downtown", stops: stops.map((s) => s[0]), secs: stops.map((s) => toS(s[1])) };
}

function schedule(trips: StaticTrip[]): Schedule {
  const byKey = new Map<string, StaticTrip[]>();
  for (const t of trips) for (const k of new Set([staticKey(t.tripId), shortKey(staticKey(t.tripId))])) byKey.set(k, [...(byKey.get(k) ?? []), t]);
  return {
    byKey,
    calendar: new Map([["Weekday", { days: [false, true, true, true, true, true, false], start: "20260101", end: "20271231" }]]),
    calendarDates: new Map(),
    stationNames: new Map(),
  };
}

describe("schedule matching", () => {
  it("derives keys from static and real-time trip ids", () => {
    expect(staticKey("AFA26GEN-1038-Weekday-00_078500_A..N55R")).toBe("078500_A..N55R");
    expect(shortKey("078500_A..N55R")).toBe("078500_A..N");
  });

  it("matches a real-time id with or without the shape suffix, on an active service day", () => {
    const s = schedule([trip("AFA-Weekday-00_078500_A..N55R", "A", [["A05N", "13:05:00"]])]);
    expect(matchTrip(s, "078500_A..N55R", DATE)?.routeId).toBe("A");
    expect(matchTrip(s, "078500_A..N", DATE)?.routeId).toBe("A");
    expect(matchTrip(s, "078500_A..N55R", "20261129")).toBeUndefined(); // Sunday
  });

  it("puts New York midnight at 05:00 UTC in winter and 04:00 UTC in summer", () => {
    expect(new Date(serviceDayStart("20261130") * 1000).toISOString()).toBe("2026-11-30T05:00:00.000Z");
    expect(new Date(serviceDayStart("20260701") * 1000).toISOString()).toBe("2026-07-01T04:00:00.000Z");
  });
});

describe("computeSubway", () => {
  const at = (hms: string) => DAY0 + hms.split(":").map(Number).reduce((a, v, i) => a + v * [3600, 60, 1][i], 0);
  const NOW = at("14:00:00");
  const stops: [string, string][] = [["A01S", "13:50:00"], ["A02S", "14:00:00"], ["A03S", "14:05:00"]];
  const trips = ["100000", "100500", "101000"].map((o) => trip(`X-Weekday-00_${o}_A..S01R`, "A", stops.map(([s, t]) => [s, t])));
  const sched = schedule(trips);
  const rt = (origin: string, lateS: number): RtTrip => ({
    tripId: `${origin}_A..S01R`, routeId: "A", startDate: DATE,
    updates: [{ stopId: "A02S", arrival: at("14:00:00") + lateS }, { stopId: "A03S", arrival: at("14:05:00") + lateS }],
  });

  it("measures delay as predicted minus scheduled at the next stop", () => {
    const out = computeSubway([rt("100000", 420), rt("100500", 360), rt("101000", 60)], sched, NOW);
    const a = out.lines.find((l) => l.routeId === "A")!;
    expect(a).toMatchObject({ trains: 3, matched: 3, medianDelayS: 360, lateTrains: 2 });
    expect(out.arrivals.filter((x) => x.stationId === "A03" && x.direction === "S")).toHaveLength(3);
  });

  it("raises a 'running late' incident only when most trains are behind", () => {
    const late = computeSubway([rt("100000", 420), rt("100500", 360), rt("101000", 300)], sched, NOW);
    expect(late.incidents).toHaveLength(1);
    expect(late.incidents[0]).toMatchObject({ source: "mta_rt", externalId: "late:A", title: "A trains running about 6 min late" });
    const fine = computeSubway([rt("100000", 30), rt("100500", 0), rt("101000", 420)], sched, NOW);
    expect(fine.incidents).toHaveLength(0);
  });

  it("doesn't count a train still sitting at its first stop toward delay", () => {
    const waiting: RtTrip = { tripId: "100000_A..S01R", routeId: "A", startDate: DATE, updates: [{ stopId: "A01S", arrival: at("14:01:00") }] };
    const out = computeSubway([waiting], sched, NOW);
    expect(out.lines[0]).toMatchObject({ trains: 1, matched: 0, medianDelayS: null });
  });

  it("still lists arrivals for trips missing from the timetable, without a delay", () => {
    const out = computeSubway([{ ...rt("999999", 0), tripId: "999999_A..S01R" }], sched, NOW);
    expect(out.arrivals[0].delayS).toBeNull();
  });
});
