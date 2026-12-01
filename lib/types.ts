export const CATEGORIES = [
  "power", "transit", "water", "heat", "streetlight", "traffic_signal",
  "gas", "internet", "cell", "weather", "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const SOURCES = ["mta", "mta_rt", "nyc311", "nws", "odin", "utility", "user"] as const;
export type SourceId = (typeof SOURCES)[number];

/** Where an incident sits on the map. */
export type IncidentLocation =
  /** Already-known geometry (a point, a polygon). */
  | { kind: "geojson"; geometry: GeoJSON.Geometry }
  /** Resolved in SQL against the GTFS static tables. */
  | { kind: "transit"; stops: { agency: string; stopId: string }[]; routes: { agency: string; routeId: string }[] }
  | { kind: "none" };

/** What every source adapter produces. The upsert layer knows nothing else. */
export interface NormalizedIncident {
  source: SourceId;
  externalId: string;
  category: Category;
  severity: 1 | 2 | 3;
  title: string;
  description?: string | null;
  startedAt: Date;
  updatedAt?: Date;
  affectedCount?: number | null;
  routes?: string[];
  location: IncidentLocation;
  raw?: unknown;
}

export interface SourceAdapter {
  id: SourceId;
  label: string;
  intervalMs: number;
  /**
   * true: the result is the complete set of active incidents, so anything
   * active from this source that is missing gets marked resolved.
   */
  fullSnapshot: boolean;
  fetch(): Promise<NormalizedIncident[]>;
  /** Optional: write data other than incidents that the last fetch produced. */
  persist?(client: import("pg").PoolClient): Promise<void>;
}

/** GeoJSON feature properties the API sends to the map. */
export interface IncidentProps {
  id: string;
  source: SourceId;
  category: Category;
  severity: number;
  title: string;
  description: string | null;
  status: "active" | "resolved";
  startedAt: string;
  updatedAt: string;
  affectedCount: number | null;
  routes: string[];
  /** MTA alert type ("Delays", "Planned - Part Suspended"…) for transit alerts. */
  alertType: string | null;
  /** Transit agencies an MTA alert names (MTASBWY = subway). Empty for other sources. */
  agencies: string[];
  confirmations: number;
}
