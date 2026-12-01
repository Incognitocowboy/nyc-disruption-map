"use client";

import { BellRing, MapPin, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CATEGORY_META } from "@/lib/categories";
import type { Category } from "@/lib/types";
import { CatIcon, fmtDist, Row } from "./ui";

export type Me = { user: { email: string } | null; unread: number; vapidPublicKey: string | null };
export type Place = { id: string; label: string; address: string; radiusM: number; categories: Category[];
  minSeverity: number; lng: number; lat: number };
type Note = { id: string; incidentId: string; distanceM: number; createdAt: string; read: boolean;
  placeLabel: string; title: string; category: Category; severity: number; status: string };

const json = (body: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const ALERT_CATS: Category[] = ["transit", "power", "water", "heat", "gas", "internet", "cell", "streetlight", "traffic_signal", "weather"];

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export default function AlertsPanel({ me, refreshMe, places, onPlacesChange, onOpenIncident, onFlyTo, banner }: {
  me: Me | null;
  refreshMe: () => Promise<void>;
  places: Place[];
  onPlacesChange: (p: Place[]) => void;
  onOpenIncident: (id: string) => void;
  onFlyTo: (lng: number, lat: number) => void;
  banner?: string;
}) {
  if (!me) return <p className="note">Loading…</p>;
  return (
    <>
      {banner && <p className="note callout">{banner}</p>}
      {me.user ? (
        <>
          <Places places={places} onChange={onPlacesChange} onFlyTo={onFlyTo} />
          <Inbox onOpenIncident={onOpenIncident} refreshMe={refreshMe} />
          <Account me={me} refreshMe={refreshMe} />
        </>
      ) : <SignIn />}
    </>
  );
}

function SignIn() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [err, setErr] = useState("");
  const [devLink, setDevLink] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("sending"); setErr("");
    const r = await fetch("/api/auth/request", json({ email }));
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setErr(d.error ?? "Couldn't send the link."); setState("idle"); return; }
    setDevLink(d.devLink ?? null);
    setState("sent");
  };
  return (
    <section className="group">
      <div className="empty">
        <BellRing size={28} strokeWidth={1.8} aria-hidden />
        <h3>Get alerts for places you care about</h3>
        <p>Save home, work or a relative's building. When a new outage or disruption shows up nearby, you get a notification.</p>
      </div>
      {state === "sent" ? (
        <div className="form">
          <p className="note">Check <b>{email}</b> for a sign-in link. It works once and expires in 15 minutes.</p>
          {devLink && <p className="note">No email service is set up yet, so here's your link: <a href={devLink}>Sign in</a></p>}
          <button type="button" className="btn" onClick={() => setState("idle")}>Use a different email</button>
        </div>
      ) : (
        <form className="form" onSubmit={submit}>
          <label className="field">
            <span>Email</span>
            <input id="email" type="email" inputMode="email" autoComplete="email" required value={email}
              onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </label>
          {err && <p className="note error">{err}</p>}
          <button className="btn primary wide" type="submit" disabled={state === "sending"}>
            {state === "sending" ? "Sending…" : "Email me a sign-in link"}</button>
          <p className="note">No password. We only use your email to sign you in.</p>
        </form>
      )}
    </section>
  );
}

function Account({ me, refreshMe }: { me: Me; refreshMe: () => Promise<void> }) {
  const [push, setPush] = useState<"unsupported" | "off" | "on" | "denied" | "busy">("busy");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !me.vapidPublicKey) return setPush("unsupported");
      if (Notification.permission === "denied") return setPush("denied");
      const reg = await navigator.serviceWorker.register("/sw.js");
      setPush((await reg.pushManager.getSubscription()) ? "on" : "off");
    })().catch(() => setPush("unsupported"));
  }, [me.vapidPublicKey]);

  const enable = async () => {
    setPush("busy"); setMsg("");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setPush(perm === "denied" ? "denied" : "off"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(me.vapidPublicKey!) });
      const r = await fetch("/api/push/subscribe", json(sub.toJSON()));
      if (!r.ok) throw new Error();
      setPush("on");
    } catch {
      setPush("off");
      setMsg("Couldn't turn on notifications in this browser.");
    }
  };
  const disable = async () => {
    setPush("busy");
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch(`/api/push/subscribe?endpoint=${encodeURIComponent(sub.endpoint)}`, { method: "DELETE" });
      await sub.unsubscribe();
    }
    setPush("off");
  };
  const test = async () => {
    const r = await fetch("/api/push/test", json({}));
    const d = await r.json();
    setMsg(d.sent ? "Test notification sent." : "No device received it. Turn notifications on first.");
  };
  const signOut = async () => { await fetch("/api/auth/logout", json({})); await refreshMe(); };

  return (
    <section className="group">
      <h3 className="group-title">This device</h3>
      <ul className="list">
        <li><div className="row">
          <span className="row-text">
            <span className="row-title">Push notifications</span>
            <span className="row-sub">
              {push === "on" ? "On for this device" : push === "denied" ? "Blocked in your browser settings" :
                push === "unsupported" ? "Not available in this browser" : push === "busy" ? "Checking…" : "Off"}
            </span>
          </span>
          {push === "off" && <button type="button" className="btn small primary" onClick={enable}>Turn on</button>}
          {push === "on" && <button type="button" className="btn small" onClick={test}>Send test</button>}
        </div></li>
        {push === "on" && <li><button type="button" className="row" onClick={disable}><span className="row-text"><span className="row-title">Turn off notifications</span></span></button></li>}
        <li><div className="row">
          <span className="row-text"><span className="row-title">Signed in</span><span className="row-sub">{me.user!.email}</span></span>
          <button type="button" className="btn small" onClick={signOut}>Sign out</button>
        </div></li>
      </ul>
      {msg && <p className="note">{msg}</p>}
      {push !== "on" && <p className="note">Alerts are always kept in Recent alerts, even without notifications.</p>}
    </section>
  );
}

function Places({ places, onChange, onFlyTo }: { places: Place[]; onChange: (p: Place[]) => void; onFlyTo: (lng: number, lat: number) => void }) {
  const [adding, setAdding] = useState(places.length === 0);
  const [confirming, setConfirming] = useState<string | null>(null);
  const remove = async (id: string) => {
    const r = await fetch(`/api/places/${id}`, { method: "DELETE" });
    if (r.ok) onChange(places.filter((p) => p.id !== id));
    setConfirming(null);
  };
  const scope = (p: Place) => `Within ${fmtDist(p.radiusM)} · ${p.minSeverity === 3 ? "severe only" : p.minSeverity === 2 ? "moderate and severe" : "everything"}` +
    (p.categories.length ? ` · ${p.categories.map((c) => CATEGORY_META[c].label).join(", ")}` : "");
  return (
    <section className="group">
      <h3 className="group-title">Saved places</h3>
      {places.length > 0 && (
        <ul className="list">
          {places.map((p) => (
            <li key={p.id}><div className="row">
              <button type="button" className="row-button" onClick={() => onFlyTo(p.lng, p.lat)}>
                <span className="row-lead"><span className="pin"><MapPin size={16} strokeWidth={2.2} /></span></span>
                <span className="row-text"><span className="row-title">{p.label}</span><span className="row-sub">{scope(p)}</span></span>
              </button>
              {confirming === p.id
                ? <button type="button" className="btn small danger" onClick={() => remove(p.id)}>Remove</button>
                : <button type="button" className="btn small" onClick={() => setConfirming(p.id)} aria-label={`Remove ${p.label}`}>Edit</button>}
            </div></li>
          ))}
        </ul>
      )}
      {adding
        ? <AddPlace onCancel={places.length ? () => setAdding(false) : undefined}
            onSaved={(p) => { onChange([...places, p]); setAdding(false); onFlyTo(p.lng, p.lat); }} />
        : <button type="button" className="btn plain" onClick={() => setAdding(true)}><Plus size={17} strokeWidth={2.4} />Add a place</button>}
    </section>
  );
}

function AddPlace({ onCancel, onSaved }: { onCancel?: () => void; onSaved: (p: Place) => void }) {
  const [label, setLabel] = useState("Home");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ label: string; lng: number; lat: number }[]>([]);
  const [picked, setPicked] = useState<{ label: string; lng: number; lat: number } | null>(null);
  const [radius, setRadius] = useState(500);
  const [minSev, setMinSev] = useState(2);
  const [cats, setCats] = useState<Category[]>([]);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const search = (v: string) => {
    setQ(v); setPicked(null);
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 3) return setResults([]);
    timer.current = setTimeout(async () => {
      const r = await fetch(`/api/geocode?q=${encodeURIComponent(v)}`).then((x) => x.json()).catch(() => ({ results: [] }));
      setResults(r.results ?? []);
    }, 250);
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!picked) return setErr("Pick an address from the suggestions.");
    setErr("");
    const r = await fetch("/api/places", json({ label, address: picked.label, lat: picked.lat, lng: picked.lng,
      radiusM: radius, minSeverity: minSev, categories: cats }));
    const d = await r.json();
    if (!r.ok) return setErr(d.error ?? "Couldn't save the place.");
    onSaved(d.place);
  };
  const toggle = (c: Category) => setCats((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]));

  return (
    <form className="form" onSubmit={save}>
      <label className="field"><span>Name</span>
        <input id="plabel" type="text" maxLength={40} required value={label} onChange={(e) => setLabel(e.target.value)} /></label>
      <label className="field"><span>Address</span>
        <input id="paddr" type="text" autoComplete="off" value={picked?.label ?? q} onChange={(e) => search(e.target.value)}
          placeholder="Start typing a New York City address" /></label>
      {!picked && results.length > 0 && (
        <ul className="list suggest" role="listbox">
          {results.map((r) => (
            <li key={r.label}><button type="button" className="row" onClick={() => { setPicked(r); setResults([]); }}>
              <span className="row-text"><span className="row-title">{r.label}</span></span></button></li>
          ))}
        </ul>
      )}
      <div className="field"><span>Alert me within</span>
        <div className="segmented" role="radiogroup" aria-label="Alert radius">
          {[250, 500, 1000, 2000].map((m) => (
            <button type="button" key={m} role="radio" aria-checked={radius === m} onClick={() => setRadius(m)}>{fmtDist(m)}</button>
          ))}
        </div>
      </div>
      {more ? (
        <>
          <div className="field"><span>How serious</span>
            <div className="segmented" role="radiogroup" aria-label="Minimum severity">
              {[[3, "Severe"], [2, "Moderate+"], [1, "Everything"]].map(([v, l]) => (
                <button type="button" key={v} role="radio" aria-checked={minSev === v} onClick={() => setMinSev(v as number)}>{l}</button>
              ))}
            </div>
          </div>
          <div className="field"><span>Only these (none = all except weather)</span>
            <div className="chips">
              {ALERT_CATS.map((c) => (
                <button type="button" key={c} className="chip" aria-pressed={cats.includes(c)} onClick={() => toggle(c)}>
                  <CatIcon cat={c} size={20} />{CATEGORY_META[c].label}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : <button type="button" className="btn plain" onClick={() => setMore(true)}>More options</button>}
      {err && <p className="note error">{err}</p>}
      <div className="actions">
        {onCancel && <button className="btn" type="button" onClick={onCancel}>Cancel</button>}
        <button className="btn primary" type="submit" disabled={!picked}>Save place</button>
      </div>
    </form>
  );
}

function Inbox({ onOpenIncident, refreshMe }: { onOpenIncident: (id: string) => void; refreshMe: () => Promise<void> }) {
  const [items, setItems] = useState<Note[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => fetch("/api/notifications").then((r) => r.json()).then((d) => alive && setItems(d.items)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const markRead = async () => {
    await fetch("/api/notifications", json({}));
    setItems((xs) => xs?.map((x) => ({ ...x, read: true })) ?? null);
    await refreshMe();
  };
  if (!items) return null;
  return (
    <section className="group">
      <div className="group-head">
        <h3 className="group-title">Recent alerts</h3>
        {items.some((i) => !i.read) && <button type="button" className="btn plain small" onClick={markRead}>Mark all read</button>}
      </div>
      {items.length === 0 ? <p className="note">Nothing yet. New disruptions near your places will show up here.</p> : (
        <ul className="list">
          {items.map((n) => (
            <Row key={n.id} onClick={() => onOpenIncident(n.incidentId)}
              lead={<CatIcon cat={n.category} />}
              title={<span style={{ fontWeight: n.read ? 500 : 650 }}>{n.title}</span>}
              sub={`${fmtDist(n.distanceM)} from ${n.placeLabel} · ${new Date(n.createdAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${n.status === "resolved" ? " · resolved" : ""}`} />
          ))}
        </ul>
      )}
    </section>
  );
}
