import { describe, expect, it } from "vitest";
import { isActiveAt, normalizeMtaFeed, severityFor, type MtaFeed } from "../worker/sources/mta";
import { normalize311, parseSocrataDate, ruleFor, type Sr } from "../worker/sources/nyc311";
import { normalizeNws } from "../worker/sources/nws";
import { normalizeUtility } from "../worker/sources/utility";

const NOW = new Date("2026-11-30T18:00:00Z");
const t = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

describe("MTA alerts", () => {
  const feed: MtaFeed = {
    header: { timestamp: t("2026-11-30T18:00:00Z") },
    entity: [
      {
        id: "lmm:alert:1",
        alert: {
          active_period: [{ start: t("2026-11-30T17:00:00Z") }],
          informed_entity: [
            { agency_id: "MTASBWY", route_id: "C" },
            { agency_id: "MTASBWY", route_id: "E" },
            { agency_id: "MTASBWY", route_id: "E", stop_id: "A25" },
          ],
          header_text: { translation: [{ text: "[C][E] delays", language: "en" }, { text: "<p>x</p>", language: "en-html" }] },
          "transit_realtime.mercury_alert": { alert_type: "Delays", updated_at: t("2026-11-30T17:30:00Z") },
        },
      },
      {
        id: "lmm:alert:future",
        alert: {
          active_period: [{ start: t("2026-12-01T02:00:00Z"), end: t("2026-12-01T06:00:00Z") }],
          informed_entity: [{ agency_id: "MTASBWY", route_id: "A" }],
          header_text: { translation: [{ text: "Planned work", language: "en" }] },
          "transit_realtime.mercury_alert": { alert_type: "Planned - Suspended" },
        },
      },
    ],
  };

  it("keeps only alerts active now and dedupes routes", () => {
    const out = normalizeMtaFeed(feed, NOW);
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("[C][E] delays");
    expect(out[0].routes).toEqual(["C", "E"]);
    expect(out[0].location).toMatchObject({ kind: "transit", stops: [{ agency: "MTASBWY", stopId: "A25" }] });
    // Metro-North reuses route ids like "3"; the agency travels with the alert.
    expect(out[0].raw).toMatchObject({ agencies: ["MTASBWY"] });
  });

  it("treats an open-ended or end=0 period as active", () => {
    expect(isActiveAt([{ start: 10 }], 20)).toBe(true);
    expect(isActiveAt([{ start: 10, end: 0 }], 20)).toBe(true);
    expect(isActiveAt([{ start: 10, end: 15 }], 20)).toBe(false);
    expect(isActiveAt(undefined, 20)).toBe(true);
  });

  it("maps alert types to severity", () => {
    expect(severityFor("Planned - Part Suspended")).toBe(3);
    expect(severityFor("Delays")).toBe(2);
    expect(severityFor("Boarding Change")).toBe(1);
  });
});

describe("311", () => {
  const base: Omit<Sr, "unique_key"> = {
    created_date: "2026-11-30T08:15:00.000", complaint_type: "HEAT/HOT WATER", descriptor: "ENTIRE BUILDING",
    incident_address: "123 EXAMPLE STREET", borough: "BROOKLYN", latitude: "40.68", longitude: "-73.95", status: "Open",
  };

  it("rolls requests about one address into one incident", () => {
    const rows = [1, 2, 3, 4, 5].map((n) => ({ ...base, unique_key: String(n) }));
    const out = normalize311(rows);
    expect(out).toHaveLength(1);
    expect(out[0].affectedCount).toBe(5);
    expect(out[0].severity).toBe(3); // 5+ requests bumps severity
    expect(out[0].title).toContain("123 Example Street");
  });

  it("ignores apartment-only heat complaints and rows without coordinates", () => {
    expect(ruleFor({ complaint_type: "HEAT/HOT WATER", descriptor: "APARTMENT ONLY" })).toBeUndefined();
    expect(normalize311([{ ...base, unique_key: "x", latitude: undefined }])).toHaveLength(0);
  });

  it("reads Socrata's floating local time as New York time", () => {
    expect(parseSocrataDate("2026-11-30T08:15:00.000").toISOString()).toBe("2026-11-30T13:15:00.000Z"); // EST
    expect(parseSocrataDate("2026-07-01T08:15:00.000").toISOString()).toBe("2026-07-01T12:15:00.000Z"); // EDT
  });
});

describe("NWS + utility", () => {
  it("falls back to zone polygons when an alert has no geometry", () => {
    const zone: GeoJSON.Polygon = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
    const out = normalizeNws(
      [{ id: "a", geometry: null, properties: { event: "Wind Advisory", severity: "Moderate",
        affectedZones: ["https://api.weather.gov/zones/forecast/NYZ072"] } }],
      new Map([["NYZ072", zone]]),
    );
    expect(out[0].severity).toBe(2);
    expect(out[0].location).toEqual({ kind: "geojson", geometry: { type: "GeometryCollection", geometries: [zone] } });
  });

  it("scales utility severity by customers out", () => {
    const g: GeoJSON.Point = { type: "Point", coordinates: [-73.9, 40.7] };
    const out = normalizeUtility([
      { id: "1", utility: "U", customersOut: 900, startedAt: NOW.toISOString(), geometry: g },
      { id: "2", utility: "U", customersOut: 60, startedAt: NOW.toISOString(), geometry: g },
      { id: "3", utility: "U", customersOut: 3, startedAt: NOW.toISOString(), geometry: g },
    ], false);
    expect(out.map((o) => o.severity)).toEqual([3, 2, 1]);
  });
});
