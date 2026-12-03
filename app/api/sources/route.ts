import { NextResponse } from "next/server";
import { SHORT_CACHE } from "@/lib/cache";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/sources — freshness and health of each feed, for the status panel. */
export async function GET() {
  const rows = await query(
    `SELECT source, last_run_at AS "lastRunAt", last_ok_at AS "lastOkAt", last_error AS "lastError",
            active_count AS "activeCount", duration_ms AS "durationMs"
       FROM source_runs
     UNION ALL
     SELECT 'user', NULL, max(updated_at), NULL, count(*) FILTER (WHERE status = 'active')::int, NULL
       FROM incidents WHERE source = 'user'
     ORDER BY 1`,
  );
  return NextResponse.json({ sources: rows }, { headers: SHORT_CACHE });
}
