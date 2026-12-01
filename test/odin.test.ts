import { describe, expect, it } from "vitest";
import { normalizeOdin, type OdinArea } from "../worker/sources/odin";

const square: GeoJSON.Polygon = { type: "Polygon", coordinates: [[[-74, 40.6], [-73.9, 40.6], [-73.9, 40.7], [-74, 40.6]]] };

describe("ODIN", () => {
  it("keeps NYC county outages and splits them by utility", () => {
    const areas: OdinArea[] = [{
      id: "36047", outageType: "COUNTY", countyName: "Kings", feature: square,
      outages: [
        { utilityName: "Utility A", state: "36", county: "047", metersOut: 600, metersServed: 10000 },
        { utilityName: "Utility B", state: "36", county: "047", metersOut: 20, metersServed: 500 },
      ],
    }];
    const out = normalizeOdin(areas);
    expect(out.map((o) => [o.externalId, o.severity, o.affectedCount])).toEqual([
      ["COUNTY:36047:Utility A", 3, 600],
      ["COUNTY:36047:Utility B", 1, 20],
    ]);
    expect(out[0].title).toBe("Utility A · 600 customers out (Kings)");
  });

  it("drops state-wide summaries and areas outside the city", () => {
    const areas: OdinArea[] = [
      { id: "36", outageType: "STATE", feature: square, outages: [{ utilityName: "U", state: "36", metersOut: 50,
        envelope: { minX: -79, minY: 40.5, maxX: -72, maxY: 45 } }] },
      { id: "04", outageType: "STATE", feature: square, outages: [{ utilityName: "U", state: "04", metersOut: 5 }] },
    ];
    expect(normalizeOdin(areas)).toEqual([]);
  });
});
