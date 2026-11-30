import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** POST /api/incidents/:id/confirm { clientId } — "affected here too". DELETE undoes it. */
async function handle(req: NextRequest, id: string, add: boolean) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!rateLimit(`confirm:${ip}`, 30, 60_000)) return NextResponse.json({ error: "Slow down." }, { status: 429 });
  const body = await req.json().catch(() => null) as { clientId?: string } | null;
  const clientId = body?.clientId;
  if (!clientId || !/^[a-zA-Z0-9-]{8,64}$/.test(clientId) || !/^[0-9a-f-]{36}$/.test(id)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const pool = getPool();
  const exists = await pool.query("SELECT 1 FROM incidents WHERE id = $1 AND status = 'active'", [id]);
  if (!exists.rowCount) return NextResponse.json({ error: "Incident not found or already resolved" }, { status: 404 });
  if (add) {
    await pool.query("INSERT INTO confirmations (incident_id, client_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, clientId]);
  } else {
    await pool.query("DELETE FROM confirmations WHERE incident_id = $1 AND client_id = $2", [id, clientId]);
  }
  // Fire the change trigger so every open map updates the count.
  await pool.query("UPDATE incidents SET updated_at = now() WHERE id = $1", [id]);
  const n = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM confirmations WHERE incident_id = $1", [id]);
  return NextResponse.json({ confirmations: n.rows[0].n });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(req, (await ctx.params).id, true);
}
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return handle(req, (await ctx.params).id, false);
}
