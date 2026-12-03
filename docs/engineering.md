# Engineering notes

The problems that took real thought, what went wrong first, and what the code does now.
Each section points at the file to read.

## 1. Computing subway delays the MTA doesn't publish

**Problem.** The MTA's GTFS-realtime trip-update feeds give each train's predicted arrival at
upcoming stops, but no delay field. "How late is the C?" has to be computed.

**Approach** (`worker/sources/mta-rt.ts`, `worker/subway/schedule.ts`):

- **Match each live train to its scheduled trip.** A real-time trip id like `078500_A..N55R`
  encodes origin time (hundredths of a minute after midnight), route, direction and shape. The
  static timetable embeds the same key after a service prefix:
  `AFA26GEN-1038-Weekday-00_078500_A..N55R`. Some real-time ids drop the shape suffix, so both
  forms are indexed. The candidate must also run on the train's service date (calendar plus
  holiday exceptions).
- **Delay = predicted − scheduled arrival at the train's next stop**, using New York local
  midnight for the service date. Midnight is computed from the offset at local noon, so
  daylight-saving days come out right (tested for both EST and EDT).
- **Ignore trains that haven't left their first stop.** Their "prediction" just echoes the
  timetable, which pulled every line's median delay to zero in the first version.
- **Per line:** trains running, median and 90th-percentile delay, and trains 5+ minutes late.
  A line becomes a map incident only when 3+ trains are measured, 2+ are late, and the median
  is 4+ minutes.

**What went wrong first.** Against the regular timetable, about half the trains on some lines
showed "no schedule match". They were running on planned-work schedules that the base GTFS
doesn't contain. Switching to the MTA's *supplemented* GTFS (the coming week's service
changes folded in) raised matched arrivals from **85% to 92%**.

**Cost.** The supplemented `stop_times.txt` is ~135 MB. The worker keeps only services active
yesterday through tomorrow and scans the buffer line by line rather than parsing it as CSV:
it loads in about 2 s with a ~420 MB peak, and reloads every 6 hours.

## 2. Two transit agencies using the same route names

**Problem.** Rows for the 3 and 5 subway lines started showing "The 5:22pm train from Grand
Central to New Haven is operating 10–15 minutes late." Metro-North numbers some of its routes
"3" and "5", and alerts were matched to lines by route id alone.

**Fix.** Alerts now carry the agencies they name (`MTASBWY`, `MNR`, `LI`, `MTA NYCT`…), and
only subway-agency alerts count against subway lines (`isSubwayAlert` in
`components/MapApp.tsx`). The geometry lookup was already keyed by `agency|route`, so the map
had been right while the list was wrong. A unit test pins the agency onto normalized alerts.

## 3. "Running late" versus "service change"

Not every MTA alert means trains are late. At rush hour, most alerts are planned work:
skipped stops, reroutes, "buses replace trains". The first home screen said "7 lines running
late" when only 3 were. Each line now gets one of four states (`lineStates` in
`components/Subway.tsx`):

| State | From |
|---|---|
| Suspended / part suspended | severity-3 alert or "suspend / no service" alert type, or a measured median of 8+ min |
| Delays | measured median 3+ min, 3+ late trains, or a "delay / slow / reduced service" alert |
| Service change | any other moderate alert (planned work, reroutes) |
| Normal | none of the above |

Measured delay and the MTA's words are combined, not either alone: a line can have no alert
yet be measurably late, or have an alert while trains still run on time.

## 4. Ingestion that is idempotent and survives bad feeds

(`worker/upsert.ts`, `worker/index.ts`)

- **One upsert per source per poll**, keyed on `(source, external_id)`. Each row stores a hash
  of its displayed content, and unchanged rows are skipped. Polling MTA every 60 s therefore
  doesn't rewrite 100+ rows or fire 100+ change notifications.
- **Snapshot semantics:** each feed returns its full current set, so anything a source stops
  reporting is marked `resolved` with a timestamp rather than deleted (kept 7 days).
- **311 roll-up:** 20 tenants reporting one dead boiler is one incident with
  `affected_count = 20`, grouped by complaint type and address. Socrata stores New York local
  time without an offset, so it is converted explicitly (tested across DST).
- **Fault isolation:** NYC Open Data returned 503s repeatedly during development. A failing
  source records its error, keeps its last good data, and shows in the app's "Data sources"
  view; the others carry on.
- **Connection loss:** when the local database was stopped, the worker crashed. An idle `pg`
  client losing its connection emits `error` on the pool, and with no listener Node exits.
  The pool now logs it and reconnects on next use, which also matters on Neon, which can
  drop idle connections.

## 5. The geospatial queries

- **Near me** (`app/api/incidents/near/route.ts`): a cheap `geom && ST_Expand(...)` bounding
  box prefilter so the GiST index is used, then `ST_DWithin` on `geography` for true meters.
- **Likely area-wide** (`app/api/hotspots/route.ts`): `ST_ClusterDBSCAN` partitioned by
  category, run in **EPSG:2263** (NY State Plane, US feet) so `eps = 1500` is a real distance,
  not degrees. Cluster outlines are `ST_Buffer(ST_ConvexHull(...))`.
- **Neighbor reports that merge** (`app/api/reports/route.ts`): a KNN lookup (`<->`) with
  `ST_DWithin` and `FOR UPDATE` in one transaction, so a second report within 150 m and 3 hours
  becomes a confirmation, and two people reporting at the same moment don't create two pins.
- **Saved-place alerts** (`worker/alerts.ts`): one `INSERT … SELECT` joins new active incidents
  to every saved place with `ST_DWithin` on geography. A `UNIQUE (place_id, incident_id)`
  constraint makes it idempotent, so running it every minute never double-notifies.

## 6. Live updates

A trigger on `incidents` calls `pg_notify` with the row id. Each web server process holds one
`LISTEN` connection, coalesces bursts into one message per 750 ms, and fans it out to every
browser over Server-Sent Events (`lib/live.ts`, `app/api/stream/route.ts`). On Neon this needs
the **direct** connection string: `LISTEN` needs a session that stays open, which PgBouncer's
transaction pooling can't hold.

## 7. Making a busy map readable

The first map drew every incident: hundreds of category-colored dots, plus every bus detour
and planned-work alert painted along its whole route. It was accurate and unreadable.
The redesign (`DESIGN.md`) follows one rule: *color only on what's wrong*.

- Points are clustered into neutral count bubbles, ringed red only when something severe is
  inside.
- Transit lines are drawn only for suspensions and severe delays. Ordinary delays and
  planned work live in the list, where they can be read.
- The home screen leads with one sentence ("11 lines delayed"), lists only the late lines,
  and folds service changes and healthy lines into one row each.
- On phones the sheet's resting height is measured after each render so it ends exactly on a
  row boundary.

## 8. A free-tier lesson: database data transfer

Two days after launch, the database stopped accepting connections: Neon's free plan allows
5 GB of data transfer a month, and the project had used 5.6 GB while compute was at 6.6 of 100
CU-hours. Every open tab reloaded every incident, with full route shapes, every 60 seconds,
including background tabs, and each reload was a full query. One tab left open for two days
was enough to use it up.

The fix had three parts:

- **Send less.** Route-wide transit alerts that aren't drawn as lines now ship as a single point.
  Geometry fell from 1.34 MB to 15 KB per load, and the whole response from ~1.5 MB to 184 KB.
- **Cache at the edge.** Read-only API responses carry `s-maxage` headers, so Vercel's CDN serves
  everyone from one copy and the database is queried at most once per window (5 minutes for
  incidents; the feeds only change every 15).
- **Stop when nobody's looking.** Polling and the live stream pause while the tab is hidden.

Worst case is now about 1.6 GB a month with someone watching around the clock.

## Known limitations

- **Con Edison and PSEG Long Island don't publish a permitted outage feed.** The DOE ODIN
  adapter is live but returns nothing for NYC until they join. Utility outages on the map
  are labelled `[Demo]`.
- **Station complexes aren't merged.** Times Sq-42 St appears as four stations (1/2/3, 7,
  N/Q/R/W, shuttle), as in the MTA's data. Grouping by the MTA's station-complex ids would fix it.
- **A platform's headsign** comes from its first arriving train, so mixed-line platforms show
  only one destination.
- **Push notifications** are implemented and tested end to end up to the push service, but
  not yet checked arriving on a physical phone.
