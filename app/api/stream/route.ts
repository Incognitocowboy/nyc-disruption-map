import { ensureConnected, subscribe } from "@/lib/live";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/stream — Server-Sent Events. Sends `change` whenever incidents
 * change in Postgres (via LISTEN/NOTIFY), plus a heartbeat so proxies keep
 * the connection open. The browser's EventSource reconnects on its own.
 */
export async function GET(req: Request) {
  await ensureConnected();
  const enc = new TextEncoder();
  let unsubscribe = () => {};
  let beat: NodeJS.Timeout;
  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: string) => {
        try { controller.enqueue(enc.encode(`event: ${event}\ndata: ${data}\n\n`)); } catch {}
      };
      send("ready", JSON.stringify({ at: new Date().toISOString() }));
      unsubscribe = subscribe((msg) => send("change", msg));
      beat = setInterval(() => send("ping", "{}"), 25_000);
      req.signal.addEventListener("abort", () => {
        clearInterval(beat);
        unsubscribe();
        try { controller.close(); } catch {}
      });
    },
    cancel() {
      clearInterval(beat);
      unsubscribe();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
