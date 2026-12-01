import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { getPool, query } from "./db";

/**
 * Passwordless accounts. A sign-in link carries a one-time token (15 min);
 * using it creates the account if needed and starts a 30-day session held
 * in an httpOnly cookie. Only SHA-256 hashes of tokens are stored, so a
 * database leak doesn't hand out live sessions.
 */
export const SESSION_COOKIE = "nyc_outage_session";
const LOGIN_TTL_MIN = 15;
const SESSION_DAYS = 30;

export type User = { id: string; email: string };

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const token = () => randomBytes(32).toString("base64url");

export function normalizeEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254 ? e : null;
}

export async function createLoginToken(email: string): Promise<string> {
  const t = token();
  await query(
    `INSERT INTO login_tokens (token_hash, email, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))`,
    [hash(t), email, LOGIN_TTL_MIN],
  );
  return t;
}

/** Spends a login token. Returns a new session token, or null if the link is invalid, used or expired. */
export async function consumeLoginToken(t: string): Promise<{ sessionToken: string; user: User } | null> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const r = await client.query<{ email: string }>(
      `UPDATE login_tokens SET used_at = now()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
        RETURNING email`, [hash(t)]);
    if (!r.rows[0]) { await client.query("ROLLBACK"); return null; }
    const u = await client.query<User>(
      `INSERT INTO users (email) VALUES ($1)
       ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
       RETURNING id, email`, [r.rows[0].email]);
    const s = token();
    await client.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
      [hash(s), u.rows[0].id, SESSION_DAYS]);
    await client.query("COMMIT");
    return { sessionToken: s, user: u.rows[0] };
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function userFromSessionToken(t: string | undefined): Promise<User | null> {
  if (!t) return null;
  const rows = await query<User>(
    `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`, [hash(t)]);
  return rows[0] ?? null;
}

export async function currentUser(): Promise<User | null> {
  return userFromSessionToken((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function endSession(t: string | undefined) {
  if (t) await query("DELETE FROM sessions WHERE token_hash = $1", [hash(t)]);
}

export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_DAYS * 86400,
};

/**
 * Sends the sign-in link. With RESEND_API_KEY set it emails through Resend;
 * otherwise (local development only) it logs the link and returns it so the
 * UI can show it.
 */
export async function sendLoginLink(email: string, url: string): Promise<{ devLink?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (key) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "NYC Disruption Map <onboarding@resend.dev>",
        to: email,
        subject: "Your sign-in link",
        text: `Sign in to NYC Disruption Map:\n\n${url}\n\nThe link works once and expires in ${LOGIN_TTL_MIN} minutes. If you didn't ask for it, ignore this email.`,
      }),
    });
    if (!res.ok) throw new Error(`email send failed: HTTP ${res.status}`);
    return {};
  }
  if (process.env.NODE_ENV === "production") throw new Error("RESEND_API_KEY is not set");
  console.log(`[auth] sign-in link for ${email}: ${url}`);
  return { devLink: url };
}
