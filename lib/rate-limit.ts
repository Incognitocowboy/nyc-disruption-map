/**
 * Fixed-window, in-memory limiter. Good enough for one server process;
 * behind several instances, move this to Postgres or Redis.
 */
const hits = new Map<string, { count: number; reset: number }>();

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) {
    hits.set(key, { count: 1, reset: now + windowMs });
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    return true;
  }
  h.count += 1;
  return h.count <= max;
}
