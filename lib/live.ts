import type pg from "pg";
import { getDirectClient } from "./db";

type Listener = (msg: string) => void;

declare global {
  var __outageLive: { listeners: Set<Listener>; client: Promise<pg.Client> | null } | undefined;
}

/**
 * One LISTEN connection per server process, fanned out to every open
 * Server-Sent Events stream. Bursts (a feed resolving 40 alerts at once)
 * are coalesced into one message per 750 ms.
 */
function hub() {
  if (!globalThis.__outageLive) globalThis.__outageLive = { listeners: new Set(), client: null };
  return globalThis.__outageLive;
}

let pending = new Set<string>();
let timer: NodeJS.Timeout | null = null;

function flush() {
  timer = null;
  const ids = [...pending];
  pending = new Set();
  const msg = JSON.stringify({ ids: ids.slice(0, 200), count: ids.length, at: new Date().toISOString() });
  for (const l of hub().listeners) l(msg);
}

async function connect(): Promise<pg.Client> {
  const client = await getDirectClient();
  await client.query("LISTEN incident_changed");
  client.on("notification", (n) => {
    try { pending.add(JSON.parse(n.payload ?? "{}").id); } catch {}
    if (!timer) timer = setTimeout(flush, 750);
  });
  const reset = () => { hub().client = null; };
  client.on("error", reset);
  client.on("end", reset);
  return client;
}

export function subscribe(fn: Listener): () => void {
  const h = hub();
  h.listeners.add(fn);
  if (!h.client) h.client = connect().catch((e) => { h.client = null; throw e; });
  return () => { h.listeners.delete(fn); };
}

export async function ensureConnected() {
  const h = hub();
  if (!h.client) h.client = connect().catch((e) => { h.client = null; throw e; });
  await h.client;
}
