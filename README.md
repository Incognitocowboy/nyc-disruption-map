# NYC Disruption Map

**Live demo: [nyc-disruption-map.vercel.app](https://nyc-disruption-map.vercel.app)**

**Is my train okay?** One live map of what's broken in New York City right now: subway
delays measured from live train positions, MTA service alerts, 311 outage reports, weather
alerts and neighbor reports, in one calm screen that updates itself.

<p align="center">
  <img src="docs/images/demo.gif" width="300" alt="Phone: '11 lines delayed' home screen, then the B train's detail (part suspended, 32 min typical delay), then live arrivals at Times Sq-42 St with per-train delays">
</p>

![Desktop: a floating panel listing delayed subway lines over a dark map of New York with clustered incident counts and suspended lines drawn in red](docs/images/desktop.png)

*Captured live during an evening rush with a B/D suspension. Nothing in these images is mocked.*

## How it works, in four lines

1. **A worker polls six public feeds** (MTA alerts, eight subway trip-update feeds, NYC 311,
   NWS, DOE ODIN, neighbor reports) and normalizes everything into one `incidents` table in PostGIS.
2. **Subway delays are computed, not reported.** The MTA publishes predicted arrivals but no
   delay figure, so each live train is matched to its scheduled trip and compared.
3. **Postgres pushes changes to the browser** (`LISTEN/NOTIFY` → Server-Sent Events), so the
   map updates within about a second without the page polling.
4. **Geospatial SQL does the thinking:** "near me" in true meters, DBSCAN clusters for
   "likely area-wide", report de-duplication, and matching new incidents to saved places.

The interesting problems, and how each was solved, are written up in
[docs/engineering.md](docs/engineering.md).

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
- **Live subway delays.** Every train's predicted arrival is compared with the timetable:
  a delay board per line, next trains with delays at any station, and a "running late"
  incident on the map when most of a line's trains are behind.
- **Alerts for places you care about.** Sign in with an emailed link (no password), save
  addresses with a radius and filters, and get a push notification when something new
  appears nearby. Every alert is also kept in an in-app inbox.

## Architecture

```
            ┌──────────────── worker (Node, tsx) ────────────────┐
 MTA GTFS-rt alerts ─┐                                            │
 Subway trip updates ┤  adapters ──► NormalizedIncident[] ──► upsert ──► PostGIS (Neon)
 NYC 311 (Socrata) ──┤  (one per source, own interval,          │         │  incidents  (GiST)
 NWS alerts ─────────┤   failures isolated)                     │         │  transit_stops/routes
 DOE ODIN outages ───┤                                          │         │  subway_arrivals, line_status
 Utility fixture ────┘                                          │         │  users, sessions, places
            │   alert matcher (every 60 s) ──► notifications ──► Web Push │  notifications, push_subscriptions
            └────────────────────────────────────────────────────┘         │
 Browser ◄── SSE /api/stream ◄── LISTEN incident_changed ◄── trigger ──────┘
    │
    └──► Next.js API routes: incidents, near, hotspots, reports, confirm, sources,
         lines, stations, arrivals, auth, me, places, push, notifications, geocode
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
| Subway delays | 8 GTFS-realtime trip-update feeds (protobuf) | 60 s | See "Live subway delays" below. |
| ODIN | `odin.ornl.gov/odi/map` | 10 min | DOE / Oak Ridge National Lab's public outage feed. Real data, but see the coverage note below. |
| NYC 311 | Socrata dataset `erm2-nwe9` | 5 min | Open requests from the last 48 h for whole-building heat loss, power outages, no water, street lights, traffic signals. **Rolled up by address**: 20 tenants reporting one boiler is one incident with `affected_count = 20`. |
| NWS | `api.weather.gov/alerts/active?zone=…` | 5 min | The six NYC forecast zones. Zone polygons are the fallback when an alert has no geometry. |
| Utility | fixture (see below) | 5 min | Neutral `UtilityOutage` shape: customers out, cause, ETR, point or polygon. |
| Neighbors | `POST /api/reports` | live | Rate-limited, NYC bounding box, merge-within-150 m. Expire after 12 h without activity. |

### Power outages: what's real and what isn't

- **311 "POWER OUTAGE" / "NO LIGHTING" requests**: real, address-level, but only what
  residents report to the city.
- **DOE ODIN** (`worker/sources/odin.ts`): the federal standard for utilities publishing
  outage data, with a public endpoint that needs no key. As of 2026-11-30, **Con Edison and
  PSEG Long Island don't participate**, so it usually returns nothing for the five
  boroughs. The adapter is live, so NYC outages appear as soon as they join.
- **Utility fixture** (`worker/sources/utility.ts`): Con Edison has no documented outage
  API, and its public map runs on internal endpoints whose terms of use are unclear, so
  this project doesn't scrape them. The adapter defines the shape a licensed feed would map
  into (commercial aggregators such as PowerOutage.us sell one) and ships with a clearly
  labelled fixture (`[Demo]` in every title). Set `UTILITY_SOURCE=off` to hide it.

### Live subway delays

The MTA's trip-update feeds give predicted arrival times but no delay field. The worker
(`worker/sources/mta-rt.ts`) matches each live train to its scheduled trip:

- Real-time trip id `078500_A..N55R` = origin time (hundredths of a minute) + route +
  direction + shape. Static ids embed the same key after a service prefix
  (`…-Weekday-00_078500_A..N55R`); both forms, with and without the shape suffix, are indexed.
- The timetable is the MTA's **supplemented** GTFS, which includes the coming week's planned
  work. Against the base timetable, trains on work schedules don't match (85% matched vs 92%).
  Only services running yesterday through tomorrow are kept in memory, and the file is
  reloaded every 6 hours. Loading takes about 2 s and peaks around 400 MB.
- A train's delay = predicted − scheduled arrival at its next stop. Trains still at their
  first stop are excluded, because their prediction just echoes the timetable.
- Per line: trains running, median and 90th-percentile delay, trains 5+ min late. When a
  line has 3+ measured trains, 2+ of them late, and a median of 4+ minutes, a "running late"
  incident goes on the map along the line.

### Accounts and alerts

- **Sign-in** (`lib/auth.ts`): an emailed one-time link (15 min) starts a 30-day session in
  an httpOnly, SameSite=Lax cookie. Only SHA-256 hashes of tokens are stored.
  State-changing routes also require same-origin JSON (`lib/http.ts`). Email goes through
  Resend when `RESEND_API_KEY` is set. In development without it, the link is logged and
  shown in the UI.
- **Saved places**: up to 10 per account, each with a radius (250 m–2 km), minimum
  severity and optional category filter. Addresses are autocompleted with NYC Planning
  Labs' GeoSearch (`/api/geocode`, the city's own address database).
- **Matching** (`worker/alerts.ts`): every minute, one `INSERT … SELECT` joins new active
  incidents to places with `ST_DWithin` on geography, and `UNIQUE (place_id, incident_id)`
  makes it idempotent. Only incidents first seen after the place was saved qualify, and
  borough-wide weather alerts only match places that ask for weather.
- **Push** (`lib/push.ts`, `public/sw.js`): standard Web Push with VAPID keys
  (`npm run vapid`). Subscriptions the browser has dropped (404/410) are deleted.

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
npm run vapid >> .env  # Web Push keys (once)
npm run ingest:once    # one pass over every feed
npm run dev            # http://localhost:3100
```

Keep the map live by running the worker alongside the app:

```bash
npm run ingest
```

Tests (adapter normalization, schedule matching and delay math, time zones, severity rules):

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

The live demo runs entirely on free tiers, step by step in [DEPLOY.md](DEPLOY.md): Neon for
Postgres + PostGIS, a scheduled GitHub Action that ingests every 15 minutes, and Vercel for the
site. On a host with an always-on process, run `npm run ingest` as a worker instead for
minute-by-minute subway delays.

## Project layout

```
docs/                engineering write-up and README images
app/api/…            Next.js route handlers (incidents, subway, auth, places, push, alerts…)
components/          MapApp (map + sidebar), Subway (line board, arrivals), Alerts (sign-in, places, inbox)
public/sw.js         service worker for push notifications
db/migrations        SQL schema: PostGIS tables, GiST indexes, NOTIFY trigger
lib/                 db pool + LISTEN hub, auth, push, shared types, category metadata
scripts/             migrate, load-gtfs-static, vapid
worker/              ingestion loop, upsert, source adapters, subway timetable, alert matcher
test/                vitest specs + fixtures
```

## Ideas for next steps

- Bus delays from MTA Bus Time's GTFS-realtime (needs a free API key).
- Tile the incidents with `ST_AsMVT` once there are tens of thousands of rows.
- A licensed Con Edison / PSEG LI outage feed, or ODIN once they participate.
