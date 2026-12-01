# Deploying the live demo (free setup)

Three free services, each doing one job:

| Piece | Runs on | Cost |
|---|---|---|
| Database (Postgres + PostGIS) | [Neon](https://neon.tech) free plan | free |
| Data updates every 15 min | GitHub Actions (`.github/workflows/ingest.yml`) | free for public repos |
| Website | [Render](https://render.com) free web service (`render.yaml`) | free |

**What "free" costs you:**
- Data refreshes every **15 minutes** (GitHub sometimes starts scheduled runs a few minutes
  late), not every minute.
- The site **sleeps after 15 minutes without visitors** and takes up to a minute to wake on the
  next visit.
- GitHub pauses scheduled workflows in a public repo after **60 days with no commits**. Push any
  commit, or re-enable the workflow under **Actions**, to restart it.

The paid alternative (always-on worker, minute-by-minute delays) is in git history: see the
`render.yaml` in commit `dddf9e1`.

## 1. Database (Neon)

1. Create a Neon project in **AWS US East**.
2. In **Settings → Compute**, keep the compute size at **0.25 CU** (the free allowance is
   counted in compute-hours, and a bigger size uses it faster).
3. In the **SQL Editor** run `CREATE EXTENSION postgis;`
4. Under **Connect**, copy the connection string with **connection pooling off** (host without
   `-pooler`). This is `DATABASE_URL` for both GitHub and Render. Live updates use
   `LISTEN/NOTIFY`, which needs a direct connection.

## 2. Secrets for GitHub Actions

Put the values in `deploy-secrets.local.txt` (gitignored; it already holds freshly generated
push keys), then load them all into the repository's Actions secrets in one command:

```bash
gh secret set -f deploy-secrets.local.txt --repo Incognitocowboy/nyc-disruption-map
```

Secrets the workflow reads: `DATABASE_URL`, `NWS_USER_AGENT`, `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, and optionally `NYC_OPEN_DATA_APP_TOKEN`.

Then start the first run by hand (it creates the tables and loads the MTA's stops):

```bash
gh workflow run "Ingest feeds" --repo Incognitocowboy/nyc-disruption-map
```

## 3. Website (Render)

1. In Render: **New → Blueprint**, connect GitHub, and pick `nyc-disruption-map`.
2. Render reads `render.yaml` and proposes one **free** web service. Fill in `DATABASE_URL`
   and the three `VAPID_*` values with the same values as above. `RESEND_API_KEY` and
   `EMAIL_FROM` are optional: without them, sign-in and saved-place alerts are off, and
   everything else works.
3. Create. The first build takes a few minutes.

## 4. Check it

- `https://<your-app>.onrender.com/api/sources` lists each feed and when it last ran.
- In GitHub, **Actions → Ingest feeds** should show a green run every ~15 minutes.
- Add the site's URL to the top of `README.md` as the live demo link.

## Notes

- The demo utility outages are labelled `[Demo]`. Set `UTILITY_SOURCE=off` in the workflow to
  hide them.
- Push notifications need HTTPS, which Render provides. On this setup, new alerts are matched
  and sent each time the workflow runs.
