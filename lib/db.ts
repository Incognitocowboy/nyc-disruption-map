import pg from "pg";

declare global {
  // Reuse one pool across Next.js dev hot reloads.
  var __outagePool: pg.Pool | undefined;
}

function connectionString(pooled: boolean): string {
  const url = (pooled && process.env.DATABASE_URL_POOLED) || process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");
  return url;
}

function needsSsl(url: string): boolean {
  return /neon\.tech|sslmode=require/.test(url);
}

/** Shared pool for short queries (API routes, the worker). */
export function getPool(): pg.Pool {
  if (!globalThis.__outagePool) {
    const url = connectionString(true);
    globalThis.__outagePool = new pg.Pool({
      connectionString: url,
      max: 5,
      ssl: needsSsl(url) ? { rejectUnauthorized: true } : undefined,
    });
    // An idle client losing its connection (database restart, Neon scaling to
    // zero, laptop sleep) emits 'error' on the pool. Unhandled, that kills the
    // process; handled, the pool discards the client and reconnects on next use.
    globalThis.__outagePool.on("error", (err) => {
      console.error("[db] idle connection lost:", err.message);
    });
  }
  return globalThis.__outagePool;
}

/**
 * A dedicated, non-pooled client. LISTEN needs a session that stays open,
 * which a PgBouncer transaction pool (Neon's "-pooler" host) cannot give.
 */
export async function getDirectClient(): Promise<pg.Client> {
  const url = connectionString(false);
  const client = new pg.Client({
    connectionString: url,
    ssl: needsSsl(url) ? { rejectUnauthorized: true } : undefined,
  });
  await client.connect();
  return client;
}

export async function query<T extends pg.QueryResultRow = any>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await getPool().query<T>(text, params);
  return res.rows;
}
