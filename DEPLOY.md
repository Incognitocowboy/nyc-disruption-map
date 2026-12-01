# Deploying

**Live:** https://nyc-disruption-map.vercel.app

The live demo runs on three free tiers, each doing one job:

| Piece | Runs on | Notes |
|---|---|---|
| Database (Postgres + PostGIS) | [Neon](https://neon.tech), created through Vercel's Neon integration | 0.25 CU, pauses after 5 idle minutes |
| Data updates every 15 min | GitHub Actions (`.github/workflows/ingest.yml`) | Free for public repos |
| Website | [Vercel](https://vercel.com) | Redeploys on every push to `main` |

**Trade-offs of the free setup:**
- Data refreshes every **15 minutes** (GitHub sometimes starts scheduled runs a few minutes
  late), so subway delays aren't minute-by-minute. The header shows when the data is from.
- Vercel ends long-lived requests after a few minutes. The browser's live-update stream
  reconnects on its own, and the page also re-checks every 2 minutes.
- GitHub pauses scheduled workflows in a public repo after **60 days with no commits**. Push any
  commit, or re-enable the workflow under **Actions**, to restart it.

## 1. Database

1. In Vercel: **Storage → Create → Neon**, region Washington, D.C. (US East), free plan.
   (Or create a project directly at neon.tech if your Neon account isn't managed by Vercel.)
2. In Neon's **SQL Editor** run `CREATE EXTENSION postgis;`
3. In **Computes**, keep the size at **0.25 CU**, since the free allowance is counted in
   compute-hours.
4. Under **Connect**, turn **connection pooling off** and copy the string (the host must not
   contain `-pooler`). Live updates use `LISTEN/NOTIFY`, which needs a direct connection.

## 2. Secrets

Put them in `deploy-secrets.local.txt` (gitignored). Generate push keys with `npm run vapid`:

```
DATABASE_URL=postgresql://…           # step 1, pooling off
VAPID_PUBLIC_KEY=…
VAPID_PRIVATE_KEY=…
VAPID_SUBJECT=https://github.com/<you>/nyc-disruption-map
NWS_USER_AGENT=nyc-disruption-map (https://github.com/<you>/nyc-disruption-map)
UTILITY_SOURCE=fixture
```

Load them into GitHub Actions, then run the first ingest by hand (it creates the tables and
loads the MTA's stops):

```bash
gh secret set -f deploy-secrets.local.txt --repo <you>/nyc-disruption-map
```

```bash
gh workflow run "Ingest feeds" --repo <you>/nyc-disruption-map
```

## 3. Website (Vercel)

1. **Add New → Project**, import the repository. Next.js is detected automatically.
2. Under **Environment Variables**, paste the whole secrets file into the Key box (Vercel
   splits it into rows).
3. **Deploy.** Optional: `RESEND_API_KEY` and `EMAIL_FROM` turn on sign-in emails. Without them,
   sign-in and saved-place alerts are off, and everything else works.

## 4. Check it

- `https://<your-app>.vercel.app/api/sources` lists each feed with its last successful run.
- In GitHub, **Actions → Ingest feeds** should show a green run every ~15 minutes.

## Other hosts

Any host that keeps a Node process running works: run `npm start` for the site and
`npm run ingest` as an always-on worker for minute-by-minute delays (the worker peaks around
420 MB while loading the subway timetable). Render's free web service also works, but Render
asks for a card on file even for free services.
