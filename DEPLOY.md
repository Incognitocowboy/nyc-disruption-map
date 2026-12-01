# Deploying the live demo

Two services on [Render](https://render.com) (the web app and the ingestion worker) and a
[Neon](https://neon.tech) Postgres database with PostGIS. `render.yaml` describes the Render
side; you create the accounts and paste the secrets.

**Cost to expect:** Neon's free tier covers this database. On Render, the web app needs a paid
instance (Starter) because it keeps a live connection open for each viewer, and the worker
needs Standard (2 GB) because the subway timetable peaks around 420 MB while loading. Check
Render's current pricing before you start.

## 1. Database (Neon)

1. Create a Neon project in the US East region (closest to the MTA feeds).
2. In the SQL editor run `CREATE EXTENSION postgis;` (the first migration also does this).
3. Copy two connection strings from the dashboard:
   - **Direct** (host without `-pooler`) → `DATABASE_URL`. Live updates use `LISTEN/NOTIFY`,
     which needs a session that stays open.
   - **Pooled** (host with `-pooler`) → `DATABASE_URL_POOLED` (optional, for API queries).

## 2. Secrets to have ready

| Variable | Where it comes from |
|---|---|
| `DATABASE_URL`, `DATABASE_URL_POOLED` | Neon, step 1 |
| `NWS_USER_AGENT` | Any contact string the Weather Service can reach you at, e.g. `nyc-disruption-map (you@example.com)` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Run `npm run vapid` locally. Use **new** keys for production, not your dev ones |
| `RESEND_API_KEY`, `EMAIL_FROM` | [Resend](https://resend.com), for sign-in emails. Without it, sign-in is disabled in production |
| `NYC_OPEN_DATA_APP_TOKEN` | Optional; raises 311 rate limits |

## 3. Render

1. Push this repository to GitHub.
2. In Render: **New → Blueprint**, pick the repository. Render reads `render.yaml` and proposes
   both services plus the `nyc-disruption-shared` environment group.
3. Fill in the secrets from step 2 in the environment group, then create.
4. The first deploy runs the migrations and loads the MTA's static GTFS (about 30 s) before
   starting the web app. The worker starts polling right away; subway data appears within a
   minute.

## 4. Check it

- `https://<your-app>.onrender.com/api/sources` lists each feed with its last successful run.
- The home screen should show a headline like "No subway delays" or "N lines delayed" within a
  minute of the worker starting.
- Add the URL to the top of `README.md` as the live demo link.

## Notes

- Push notifications need HTTPS, which Render provides.
- The demo utility outages are labelled `[Demo]`. Set `UTILITY_SOURCE=off` to hide them.
- Neon's free tier suspends idle databases. The worker polls every minute, so it stays
  awake. The pool reconnects automatically if a connection drops.
