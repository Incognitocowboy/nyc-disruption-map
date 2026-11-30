import { createHash } from "node:crypto";
import type pg from "pg";
import type { NormalizedIncident, SourceId } from "../lib/types";

export type RunStats = { upserted: number; resolved: number; active: number };

function toRow(i: NormalizedIncident) {
  const loc = i.location;
  const row = {
    external_id: i.externalId,
    category: i.category,
    severity: i.severity,
    title: i.title,
    description: i.description ?? null,
    started_at: i.startedAt.toISOString(),
    updated_at: (i.updatedAt ?? i.startedAt).toISOString(),
    affected_count: i.affectedCount ?? null,
    routes: i.routes ?? [],
    loc_kind: loc.kind,
    geojson: loc.kind === "geojson" ? loc.geometry : null,
    stop_keys: loc.kind === "transit" ? loc.stops.map((s) => `${s.agency}|${s.stopId}`) : [],
    route_keys: loc.kind === "transit" ? loc.routes.map((r) => `${r.agency}|${r.routeId}`) : [],
    raw: i.raw ?? null,
  };
  const content_hash = createHash("sha1")
    .update(JSON.stringify([row.category, row.severity, row.title, row.description, row.affected_count,
      row.routes, row.geojson, row.stop_keys, row.route_keys]))
    .digest("hex");
  return { ...row, content_hash };
}

/**
 * Upserts one source's batch in a single statement, then (for snapshot
 * sources) resolves whatever that source no longer reports.
 * Transit geometry is resolved here, in SQL, from the GTFS static tables:
 * the affected stops if the alert names any, otherwise the route lines.
 */
export async function applyBatch(
  client: pg.PoolClient,
  source: SourceId,
  incidents: NormalizedIncident[],
  fullSnapshot: boolean,
): Promise<RunStats> {
  // Deduplicate within the batch: ON CONFLICT can't touch one row twice.
  const rows = [...new Map(incidents.map((i) => [i.externalId, toRow(i)])).values()];
  await client.query("BEGIN");
  try {
    const up = await client.query(
      `WITH input AS (
         SELECT * FROM jsonb_to_recordset($2::jsonb) AS x(
           external_id text, category text, severity int, title text, description text,
           started_at timestamptz, updated_at timestamptz, affected_count int, routes text[],
           loc_kind text, geojson jsonb, stop_keys text[], route_keys text[], raw jsonb, content_hash text)
       )
       INSERT INTO incidents AS i (source, external_id, category, severity, title, description,
         status, started_at, updated_at, affected_count, routes, geom, raw, content_hash)
       SELECT $1, x.external_id, x.category::incident_category, x.severity, x.title, x.description,
         'active', x.started_at, x.updated_at, x.affected_count, x.routes,
         CASE x.loc_kind
           WHEN 'geojson' THEN ST_SetSRID(ST_GeomFromGeoJSON(x.geojson::text), 4326)
           WHEN 'transit' THEN COALESCE(
             (SELECT ST_Collect(s.geom) FROM transit_stops s
               WHERE s.agency_id || '|' || s.stop_id = ANY(x.stop_keys)),
             -- Collecting MultiLineStrings yields a GeometryCollection; flatten
             -- it back to one MultiLineString so the map styles it as a line.
             (SELECT ST_Multi(ST_CollectionExtract(ST_Collect(r.geom), 2)) FROM transit_routes r
               WHERE r.geom IS NOT NULL AND r.agency_id || '|' || r.route_id = ANY(x.route_keys)))
         END,
         x.raw, x.content_hash
       FROM input x
       ON CONFLICT (source, external_id) DO UPDATE SET
         category = EXCLUDED.category, severity = EXCLUDED.severity, title = EXCLUDED.title,
         description = EXCLUDED.description, status = 'active', resolved_at = NULL,
         updated_at = GREATEST(EXCLUDED.updated_at, now()), affected_count = EXCLUDED.affected_count,
         routes = EXCLUDED.routes, geom = EXCLUDED.geom, raw = EXCLUDED.raw,
         content_hash = EXCLUDED.content_hash
       WHERE i.content_hash IS DISTINCT FROM EXCLUDED.content_hash OR i.status <> 'active'`,
      [source, JSON.stringify(rows)],
    );

    let resolved = 0;
    if (fullSnapshot) {
      const r = await client.query(
        `UPDATE incidents SET status = 'resolved', resolved_at = now(), updated_at = now()
          WHERE source = $1 AND status = 'active' AND NOT (external_id = ANY($2::text[]))`,
        [source, rows.map((r) => r.external_id)],
      );
      resolved = r.rowCount ?? 0;
    }
    const active = await client.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM incidents WHERE source = $1 AND status = 'active'", [source]);
    await client.query("COMMIT");
    return { upserted: up.rowCount ?? 0, resolved, active: active.rows[0].n };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  }
}

/** Housekeeping that isn't tied to one feed. */
export async function maintenance(client: pg.PoolClient) {
  // Neighbor reports fade out after 12 h with no new confirmations.
  await client.query(
    `UPDATE incidents i SET status = 'resolved', resolved_at = now(), updated_at = now()
      WHERE source = 'user' AND status = 'active'
        AND GREATEST(i.updated_at, COALESCE((SELECT max(created_at) FROM confirmations c WHERE c.incident_id = i.id), i.updated_at))
            < now() - interval '12 hours'`,
  );
  // Keep resolved history for a week, then drop it.
  await client.query(
    "DELETE FROM incidents WHERE status = 'resolved' AND resolved_at < now() - interval '7 days'",
  );
}
