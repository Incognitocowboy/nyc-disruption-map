import * as webpush from "web-push";

/**
 * Web Push with VAPID keys (generate once: `npm run vapid`). Without keys
 * the app still records alerts in each person's in-app inbox; it just
 * can't push them to the device.
 */
let configured: boolean | null = null;

export function pushConfigured(): boolean {
  if (configured !== null) return configured;
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  configured = !!(pub && priv);
  if (configured) webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@localhost", pub!, priv!);
  return configured;
}

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
export type PushPayload = { title: string; body: string; url: string; tag?: string };

/** Returns "gone" when the browser has dropped the subscription (delete it). */
export async function sendPush(t: PushTarget, payload: PushPayload): Promise<"ok" | "gone" | "error"> {
  if (!pushConfigured()) return "error";
  try {
    await webpush.sendNotification(
      { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
      JSON.stringify(payload),
      { TTL: 3600, urgency: "high" },
    );
    return "ok";
  } catch (e: any) {
    if (e?.statusCode === 404 || e?.statusCode === 410) return "gone";
    console.error("[push] send failed:", e?.statusCode ?? "", e?.body ?? e?.message);
    return "error";
  }
}
