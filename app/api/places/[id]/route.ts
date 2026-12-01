import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { rejectCrossSite, unauthorized } from "@/lib/http";

export const dynamic = "force-dynamic";

/** DELETE /api/places/:id — stop watching a place (only your own). */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const bad = rejectCrossSite(req);
  if (bad) return bad;
  const user = await currentUser();
  if (!user) return unauthorized();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const rows = await query("DELETE FROM places WHERE id = $1 AND user_id = $2 RETURNING id", [id, user.id]);
  return rows.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
