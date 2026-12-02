/**
 * Ingestion worker. Polls each source on its own interval, normalizes, and
 * upserts into PostGIS. A failing source records its error and retries on
 * the next tick without affecting the others.
 *
 *   npm run ingest        # long-running
 *   npm run ingest:once   # one pass over every source, then exit (cron / CI)
 */
import "dotenv/config";
import { getPool } from "../lib/db";
import type { SourceAdapter } from "../lib/types";
import { matchAndNotify } from "./alerts";
import { mtaAdapter } from "./sources/mta";
import { mtaRtAdapter } from "./sources/mta-rt";
import { odinAdapter } from "./sources/odin";
import { nwsAdapter } from "./sources/nws";
import { nyc311Adapter } from "./sources/nyc311";
import { utilityAdapter } from "./sources/utility";
import { applyBatch, maintenance } from "./upsert";

export const ADAPTERS: SourceAdapter[] = [mtaAdapter, mtaRtAdapter, nyc311Adapter, nwsAdapter, odinAdapter, utilityAdapter];

async function runSource(a: SourceAdapter) {
  const pool = getPool();
  const t0 = Date.now();
  // If the database can't be reached, log and try again next tick instead of crashing.
  let client: import("pg").PoolClient;
  try {
    client = await pool.connect();
  } catch (err) {
    console.error(`[${a.id}] database unreachable: ${err instanceof Error ? err.message : err}`);
    return;
  }
  try {
    const items = await a.fetch();
    const stats = await applyBatch(client, a.id, items, a.fullSnapshot);
    if (a.persist) await a.persist(client);
    const ms = Date.now() - t0;
    await client.query(
      `INSERT INTO source_runs (source, last_run_at, last_ok_at, last_error, active_count, upserted, resolved, duration_ms)
       VALUES ($1, now(), now(), NULL, $2, $3, $4, $5)
       ON CONFLICT (source) DO UPDATE SET last_run_at = now(), last_ok_at = now(), last_error = NULL,
         active_count = $2, upserted = $3, resolved = $4, duration_ms = $5`,
      [a.id, stats.active, stats.upserted, stats.resolved, ms],
    );
    console.log(`[${a.id}] ${items.length} fetched · ${stats.upserted} changed · ${stats.resolved} resolved · ${stats.active} active · ${ms} ms`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[${a.id}] failed: ${msg}`);
    await client.query(
      `INSERT INTO source_runs (source, last_run_at, last_error) VALUES ($1, now(), $2)
       ON CONFLICT (source) DO UPDATE SET last_run_at = now(), last_error = $2`,
      [a.id, msg.slice(0, 500)],
    ).catch(() => {});
  } finally {
    client.release();
  }
}

async function runMaintenance() {
  const client = await getPool().connect();
  try { await maintenance(client); } finally { client.release(); }
}

async function runAlerts() {
  let client: import("pg").PoolClient;
  try {
    client = await getPool().connect();
  } catch (e) {
    console.error("[alerts] database unreachable:", e instanceof Error ? e.message : e);
    return;
  }
  try {
    const r = await matchAndNotify(client);
    if (r.created || r.pushed) console.log(`[alerts] ${r.created} new matches · ${r.pushed} pushes sent`);
  } catch (e) {
    console.error("[alerts]", e instanceof Error ? e.message : e);
  } finally {
    client.release();
  }
}

async function main() {
  const once = process.argv.includes("--once");
  if (once) {
    await Promise.all(ADAPTERS.map(runSource));
    await runMaintenance();
    await runAlerts();
    await getPool().end();
    return;
  }
  for (const a of ADAPTERS) {
    let busy = false;
    const tick = async () => {
      if (busy) return; // never overlap runs of one source
      busy = true;
      try { await runSource(a); } finally { busy = false; }
    };
    void tick();
    setInterval(tick, a.intervalMs);
  }
  setInterval(() => void runAlerts(), 60_000);
  setInterval(() => void runMaintenance().catch((e) => console.error("[maintenance]", e)), 10 * 60_000);
  console.log(`worker running: ${ADAPTERS.map((a) => `${a.id}/${a.intervalMs / 1000}s`).join(", ")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
