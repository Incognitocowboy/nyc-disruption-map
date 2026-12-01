/**
 * Loads stops and route shapes from the MTA's static GTFS zips into
 * transit_stops / transit_routes, so real-time alerts (which only carry
 * route_id and stop_id) can be placed on the map.
 *
 *   npm run gtfs:load            # every feed
 *   npm run gtfs:load -- subway  # just one
 *   npm run gtfs:load -- --if-empty  # only when nothing is loaded yet
 *
 * Zips are cached in .cache/gtfs. Re-running replaces each agency's rows.
 */
import "dotenv/config";
import AdmZip from "adm-zip";
import { parse } from "csv-parse/sync";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { getPool } from "../lib/db";

type Feed = { key: string; file: string; agency: string; mode: "subway" | "bus" | "rail" };

// agency ids match the ones the real-time alerts feed uses, which differ
// from the agency_id written inside some static zips.
const FEEDS: Feed[] = [
  { key: "subway", file: "gtfs_subway.zip", agency: "MTASBWY", mode: "subway" },
  { key: "bus-bk", file: "gtfs_b.zip", agency: "MTA NYCT", mode: "bus" },
  { key: "bus-bx", file: "gtfs_bx.zip", agency: "MTA NYCT", mode: "bus" },
  { key: "bus-mn", file: "gtfs_m.zip", agency: "MTA NYCT", mode: "bus" },
  { key: "bus-qn", file: "gtfs_q.zip", agency: "MTA NYCT", mode: "bus" },
  { key: "bus-si", file: "gtfs_si.zip", agency: "MTA NYCT", mode: "bus" },
  { key: "bus-mtabc", file: "gtfs_busco.zip", agency: "MTABC", mode: "bus" },
  { key: "lirr", file: "gtfslirr.zip", agency: "LI", mode: "rail" },
  { key: "mnr", file: "gtfsmnr.zip", agency: "MNR", mode: "rail" },
];
const BASE = "https://rrgtfsfeeds.s3.amazonaws.com/";
const CACHE = path.join(import.meta.dirname, "..", ".cache", "gtfs");

async function download(feed: Feed): Promise<Buffer> {
  await mkdir(CACHE, { recursive: true });
  const dest = path.join(CACHE, feed.file);
  try {
    const s = await stat(dest);
    if (Date.now() - s.mtimeMs < 7 * 864e5) return readFile(dest);
  } catch {}
  const res = await fetch(BASE + feed.file);
  if (!res.ok) throw new Error(`${feed.file}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(dest, buf);
  return buf;
}

function table(zip: AdmZip, name: string): Record<string, string>[] {
  const entry = zip.getEntry(name);
  if (!entry) return [];
  return parse(entry.getData(), { columns: true, skip_empty_lines: true, bom: true, relax_quotes: true });
}

async function loadFeed(feed: Feed, seenRoutes: Set<string>) {
  const t0 = Date.now();
  const zip = new AdmZip(await download(feed));
  const stops = table(zip, "stops.txt");
  const routes = table(zip, "routes.txt");
  const trips = table(zip, "trips.txt");
  const shapes = table(zip, "shapes.txt");

  // shape_id -> ordered coordinates
  const shapePts = new Map<string, [number, number, number][]>();
  for (const s of shapes) {
    const arr = shapePts.get(s.shape_id) ?? [];
    arr.push([Number(s.shape_pt_sequence), Number(s.shape_pt_lon), Number(s.shape_pt_lat)]);
    shapePts.set(s.shape_id, arr);
  }
  // route_id -> distinct shape ids
  const routeShapes = new Map<string, Set<string>>();
  for (const t of trips) {
    if (!t.shape_id) continue;
    const set = routeShapes.get(t.route_id) ?? new Set();
    set.add(t.shape_id);
    routeShapes.set(t.route_id, set);
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Several bus zips share one agency id, so stops are replaced per stop_id
    // rather than wiping the agency.
    const BATCH = 2000;
    for (let i = 0; i < stops.length; i += BATCH) {
      const chunk = stops.slice(i, i + BATCH).filter((s) => s.stop_lat && s.stop_lon);
      await client.query(
        `INSERT INTO transit_stops (agency_id, stop_id, parent_id, name, geom)
         SELECT $1, s.id, NULLIF(s.parent, ''), s.name, ST_SetSRID(ST_MakePoint(s.lon, s.lat), 4326)
         FROM unnest($2::text[], $3::text[], $4::text[], $5::float8[], $6::float8[]) AS s(id, parent, name, lon, lat)
         ON CONFLICT (agency_id, stop_id) DO UPDATE
           SET parent_id = EXCLUDED.parent_id, name = EXCLUDED.name, geom = EXCLUDED.geom`,
        [
          feed.agency,
          chunk.map((s) => s.stop_id),
          chunk.map((s) => s.parent_station ?? ""),
          chunk.map((s) => s.stop_name),
          chunk.map((s) => Number(s.stop_lon)),
          chunk.map((s) => Number(s.stop_lat)),
        ],
      );
    }

    for (const r of routes) {
      const key = `${feed.agency}:${r.route_id}`;
      const ids = [...(routeShapes.get(r.route_id) ?? [])];
      const lines = ids
        .map((id) => shapePts.get(id))
        .filter((pts): pts is [number, number, number][] => !!pts && pts.length > 1)
        .map((pts) => "(" + pts.sort((a, b) => a[0] - b[0]).map((p) => `${p[1]} ${p[2]}`).join(",") + ")");
      const wkt = lines.length ? `MULTILINESTRING(${lines.join(",")})` : null;
      // When the same route appears in two borough zips, merge geometries.
      const merge = seenRoutes.has(key);
      seenRoutes.add(key);
      await client.query(
        `INSERT INTO transit_routes (agency_id, route_id, short_name, long_name, color, mode, geom)
         VALUES ($1, $2, $3, $4, $5, $6,
           CASE WHEN $7::text IS NULL THEN NULL
                ELSE ST_Multi(ST_SimplifyPreserveTopology(ST_GeomFromText($7, 4326), 0.00003)) END)
         ON CONFLICT (agency_id, route_id) DO UPDATE SET
           short_name = EXCLUDED.short_name, long_name = EXCLUDED.long_name,
           color = EXCLUDED.color, mode = EXCLUDED.mode,
           geom = CASE WHEN $8 AND transit_routes.geom IS NOT NULL AND EXCLUDED.geom IS NOT NULL
                       THEN ST_Multi(ST_CollectionExtract(ST_Collect(transit_routes.geom, EXCLUDED.geom), 2))
                       ELSE COALESCE(EXCLUDED.geom, transit_routes.geom) END`,
        [feed.agency, r.route_id, r.route_short_name || null, r.route_long_name || null,
         r.route_color ? `#${r.route_color}` : null, feed.mode, wkt, merge],
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  console.log(`${feed.key}: ${stops.length} stops, ${routes.length} routes (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

async function main() {
  const args = process.argv.slice(2);
  // --if-empty: skip when stops are already loaded (scheduled runs call this every time).
  if (args.includes("--if-empty")) {
    const { rows } = await getPool().query<{ n: number }>("SELECT count(*)::int AS n FROM transit_stops");
    if (rows[0].n > 0) {
      console.log(`static GTFS already loaded (${rows[0].n} stops); skipping`);
      await getPool().end();
      return;
    }
  }
  const only = args.filter((a) => !a.startsWith("--"));
  const feeds = only.length ? FEEDS.filter((f) => only.includes(f.key) || only.includes(f.mode)) : FEEDS;
  const seen = new Set<string>();
  for (const f of feeds) await loadFeed(f, seen);
  await getPool().end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
