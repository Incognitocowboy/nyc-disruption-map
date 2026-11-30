# NYC Disruption Map

When the power, the subway or the water goes out, the information is scattered across
agency sites, utility maps and social posts. This app pulls the official feeds and
neighbor reports into **one live map of New York City**, and answers the question
people actually have: *what's broken near me, and is it just me?*

## What it does

- **One map, many sources.** MTA subway/bus/LIRR/Metro-North alerts, NYC 311 service
  requests, National Weather Service alerts, electric-utility outages, and neighbor reports.
- **Live.** Changes in Postgres are pushed to every open browser within about a second
  (Postgres `LISTEN/NOTIFY` → Server-Sent Events). No polling loop in the client.
- **"Near me".** Active disruptions within 800 m of you, nearest first, measured in real
  meters with PostGIS geography.
- **"Likely area-wide".** DBSCAN clustering finds places where several independent
  reports of the same thing sit close together.
- **Neighbor reports that deduplicate themselves.** A second report of the same problem
  within 150 m and 3 hours becomes a confirmation instead of a new pin.

## Architecture

```
            ┌──────────────── worker (Node, tsx) ────────────────┐
 MTA GTFS-rt alerts ─┐                                            │
 NYC 311 (Socrata) ──┤  adapters ──► NormalizedIncident[] ──► upsert ──► PostGIS (Neon)
 NWS alerts ─────────┤  (one per source, own interval,          │         │  incidents  (GiST)
 Utility outages ────┘   failures isolated)                     │         │  transit_stops/routes
            └────────────────────────────────────────────────────┘         │  confirmations
                                                                           │  source_runs
 Browser ◄── SSE /api/stream ◄── LISTEN incident_changed ◄── trigger ──────┘
    │
    └──► Next.js API routes: /api/incidents  /api/incidents/near  /api/hotspots
                             /api/reports    /api/incidents/:id/confirm  /api/sources
```

### Ingestion

Each source is a small adapter (`worker/sources/*.ts`) that fetches and returns
`NormalizedIncident[]`. The adapters are pure apart from `fetch`, so they're unit-tested
against fixtures. The upsert layer (`worker/upsert.ts`) is shared and does the
interesting work:

- **Idempotent.** Upserts on `(source, external_id)`. Each row carries a content hash,
  and unchanged rows are skipped. Polling MTA every 60 s doesn't rewrite 100+ rows or
  fire 100+ notifications when nothing changed.
- **Snapshot semantics.** Every feed here returns its full current set, so anything a
  source stops reporting is marked `resolved` (with `resolved_at`), not deleted.
  Resolved history is kept for 7 days.
- **Geometry resolved in SQL.** GTFS-realtime alerts carry only `route_id` / `stop_id`.
  The upsert looks those up in `transit_stops` / `transit_routes` (loaded from the MTA's
  static GTFS by `npm run gtfs:load`). An alert gets its affected stops if it names any,
  otherwise the route lines.
- **Fault isolation.** A source that fails (311's API returns 503 now and then) records
  the error in `source_runs` and keeps its last good data. The UI shows per-source
  freshness and errors.

| Source | Feed | Interval | Notes |
|---|---|---|---|
| MTA | `api-endpoint.mta.info … camsys/all-alerts.json` | 60 s | GTFS-realtime with MTA's "mercury" extension for alert type. No key needed. Only alerts whose `active_period` covers now are shown. |
| NYC 311 | Socrata dataset `erm2-nwe9` | 5 min | Open requests from the last 48 h for whole-building heat loss, power outages, no water, street lights, traffic signals. **Rolled up by address**: 20 tenants reporting one boiler is one incident with `affected_count = 20`. |
| NWS | `api.weather.gov/alerts/active?zone=…` | 5 min | The six NYC forecast zones. Zone polygons are the fallback when an alert has no geometry. |
| Utility | fixture (see below) | 5 min | Neutral `UtilityOutage` shape: customers out, cause, ETR, point or polygon. |
| Neighbors | `POST /api/reports` | live | Rate-limited, NYC bounding box, merge-within-150 m. Expire after 12 h without activity. |

### Utility outages: why a fixture

Con Edison doesn't publish a documented outage API. Its public map runs on internal
endpoints whose terms of use are unclear, so this project doesn't scrape them. The
adapter (`worker/sources/utility.ts`) defines the shape any real feed would map into, and
ships with a clearly labelled fixture (`[Demo]` in every title). To go live, write a
fetcher that returns `UtilityOutage[]` from a feed you're allowed to use: licensed
utility data, a state PSC feed, or a commercial aggregator. Then set `UTILITY_SOURCE`.

### Geospatial queries worth reading

- **Near me** (`app/api/incidents/near/route.ts`): `geom && ST_Expand(...)` prefilter so
  the GiST index is used, then `ST_DWithin` on `geography` for true meters.
- **Hotspots** (`app/api/hotspots/route.ts`): `ST_ClusterDBSCAN` partitioned by category,
  run in **EPSG:2263** (NY State Plane, US feet) so `eps = 1500` is a real distance.
  Cluster areas are `ST_Buffer(ST_ConvexHull(...))` transformed back to WGS84.
- **Report merging** (`app/api/reports/route.ts`): KNN (`<->`) with `ST_DWithin` and
  `FOR UPDATE` in one transaction, so two neighbors reporting at once don't create two pins.
- **Viewport query** (`app/api/incidents/route.ts`): `&& ST_MakeEnvelope(...)` with
  server-side `ST_SimplifyPreserveTopology` and 5-decimal GeoJSON to keep payloads small.

## Running it locally

Needs Node 20+ and Docker.

```bash
cp .env.example .env
npm install
npm run db:up          # PostGIS 17 in Docker on port 54329
npm run db:migrate
npm run gtfs:load      # ~30 s: MTA static GTFS → stops + route shapes
npm run ingest:once    # one pass over every feed
npm run dev            # http://localhost:3100
```

Keep the map live by running the worker alongside the app:

```bash
npm run ingest
```

Tests (adapter normalization, time zones, severity rules):

```bash
npm test
```

## Moving to Neon

1. Create a Neon project, then run `CREATE EXTENSION postgis;` in the SQL editor
   (the migration also does this).
2. Put the **direct** connection string (host without `-pooler`) in `DATABASE_URL`.
   `LISTEN/NOTIFY` needs a session that stays open, which Neon's PgBouncer pooler
   (transaction mode) can't provide. Optionally set `DATABASE_URL_POOLED` to the pooled
   string for the short API queries.
3. `npm run db:migrate && npm run gtfs:load && npm run ingest:once`.

## Deploying

- **Web app:** any Node host that keeps a process running (Fly.io, Render, Railway)
  handles the SSE stream directly. On Vercel, SSE functions time out, so swap
  `/api/stream` for a hosted pub/sub (Ably, Pusher) fed by the worker. The client already
  falls back to polling every 2 minutes.
- **Worker:** a small always-on process (`npm run ingest`), or `npm run ingest:once` on a
  1-minute cron (GitHub Actions, Fly Machines).

## Project layout

```
app/api/…            Next.js route handlers (incidents, near, hotspots, reports, stream, sources)
components/MapApp    MapLibre map + sidebar (client component)
db/migrations        SQL schema: PostGIS tables, GiST indexes, NOTIFY trigger
lib/                 db pool + LISTEN hub, shared types, category metadata
scripts/             migrate, load-gtfs-static
worker/              ingestion loop, upsert, source adapters
test/                vitest specs + fixtures
```

## Ideas for next steps

- Bus vehicle positions and subway trip updates for real-time delay estimation.
- Tile the incidents with `ST_AsMVT` once there are tens of thousands of rows.
- Push notifications for "something new within 500 m of my saved address".
- An official utility feed once one is licensed.
