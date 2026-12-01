import type pg from "pg";
import { sendPush } from "../lib/push";

/**
 * Matches new incidents against everyone's saved places, records each match
 * once in `notifications` (the in-app inbox), then pushes the unsent ones to
 * the person's devices.
 *
 * A match needs: the incident appeared after the place was saved and within
 * the last 2 hours, is within the place's radius (true meters), meets the
 * place's minimum severity and category filter. Weather alerts cover whole
 * boroughs, so they only match places that ask for weather explicitly.
 */
export const MATCH_SQL = `
  INSERT INTO notifications (user_id, place_id, incident_id, distance_m)
  SELECT p.user_id, p.id, i.id, round(ST_Distance(i.geom::geography, p.geom::geography))::int
    FROM places p
    JOIN incidents i
      ON i.status = 'active'
     AND i.geom IS NOT NULL
     AND i.created_at > p.created_at
     AND i.created_at > now() - interval '2 hours'
     AND i.severity >= p.min_severity
     AND (CASE WHEN cardinality(p.categories) = 0 THEN i.category <> 'weather'
               ELSE i.category = ANY(p.categories) END)
     AND i.geom && ST_Expand(p.geom, p.radius_m / 70000.0)
     AND ST_DWithin(i.geom::geography, p.geom::geography, p.radius_m)
  ON CONFLICT (place_id, incident_id) DO NOTHING`;

export async function matchAndNotify(client: pg.PoolClient): Promise<{ created: number; pushed: number }> {
  const created = (await client.query(MATCH_SQL)).rowCount ?? 0;

  const due = await client.query<{
    id: string; user_id: string; title: string; label: string; distance_m: number; incident_id: string;
  }>(`SELECT n.id, n.user_id, i.title, p.label, n.distance_m, n.incident_id
        FROM notifications n
        JOIN incidents i ON i.id = n.incident_id
        JOIN places p ON p.id = n.place_id
       WHERE n.pushed_at IS NULL AND n.created_at > now() - interval '1 hour'
       ORDER BY n.created_at
       LIMIT 500`);

  let pushed = 0;
  for (const n of due.rows) {
    const subs = await client.query<{ endpoint: string; p256dh: string; auth: string }>(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1", [n.user_id]);
    for (const s of subs.rows) {
      const r = await sendPush(s, {
        title: `Near ${n.label}: ${n.title}`.slice(0, 120),
        body: `${n.distance_m < 1000 ? `${n.distance_m} m` : `${(n.distance_m / 1000).toFixed(1)} km`} from ${n.label}. Tap to see it on the map.`,
        url: `/?incident=${n.incident_id}`,
        tag: n.incident_id,
      });
      if (r === "ok") pushed++;
      if (r === "gone") await client.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [s.endpoint]);
    }
    // Mark as handled even with no devices: the inbox still shows it.
    await client.query("UPDATE notifications SET pushed_at = now() WHERE id = $1", [n.id]);
  }
  return { created, pushed };
}
