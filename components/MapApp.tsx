"use client";

import type { GeoJSONSource, Map as MlMap, Marker } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CATEGORY_META, SEVERITY_LABEL, SOURCE_META } from "@/lib/categories";
import { NYC_BBOX, NYC_CENTER } from "@/lib/geo";
import type { Category, IncidentProps, SourceId } from "@/lib/types";

type Feature = GeoJSON.Feature<GeoJSON.Geometry, IncidentProps>;
type FC = GeoJSON.FeatureCollection<GeoJSON.Geometry, IncidentProps>;
type Bbox = [number, number, number, number];
type Hotspot = { category: Category; incidents: number; reports: number; severity: number; area: GeoJSON.Geometry; center: GeoJSON.Point };
type SourceRow = { source: SourceId; lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; activeCount: number };
type NearRow = IncidentProps & { distanceM: number };
type Tab = "view" | "near" | "report";

const ALL_CATS = Object.keys(CATEGORY_META) as Category[];
const REPORTABLE: Category[] = ["power", "internet", "cell", "water", "gas", "heat", "transit", "streetlight", "traffic_signal", "other"];
const BASEMAP_LIGHT = "https://tiles.openfreemap.org/styles/positron";
const BASEMAP_DARK = "https://tiles.openfreemap.org/styles/dark";

/* ---------------------------------------------------------------- utils */
function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
function fmtDist(m: number) { return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`; }

function geomBbox(g: GeoJSON.Geometry): Bbox {
  const b: Bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c: any): void => {
    if (typeof c[0] === "number") {
      b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]);
      b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]);
    } else c.forEach(walk);
  };
  if (g.type === "GeometryCollection") g.geometries.forEach((x) => { const s = geomBbox(x); walk([[s[0], s[1]], [s[2], s[3]]]); });
  else walk((g as any).coordinates);
  return b;
}
const intersects = (a: Bbox, b: Bbox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

function clientId(): string {
  try {
    let id = localStorage.getItem("nyc-outage-client");
    if (!id) { id = crypto.randomUUID(); localStorage.setItem("nyc-outage-client", id); }
    return id;
  } catch { return crypto.randomUUID(); }
}

const colorExpr: any = ["match", ["get", "category"], ...ALL_CATS.flatMap((c) => [c, CATEGORY_META[c].color]), "#888"];

/* ------------------------------------------------------------ component */
export default function MapApp() {
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const tabRef = useRef<Tab>("view");

  const [data, setData] = useState<FC | null>(null);
  const [hotspots, setHotspots] = useState<Hotspot[]>([]);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [catsOn, setCatsOn] = useState<Set<Category>>(() => new Set(ALL_CATS));
  const [tab, setTab] = useState<Tab>("view");
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<Bbox>([NYC_BBOX.west, NYC_BBOX.south, NYC_BBOX.east, NYC_BBOX.north]);
  const [live, setLive] = useState<"connecting" | "live" | "down">("connecting");
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [pending, setPending] = useState<{ lng: number; lat: number } | null>(null);
  const [near, setNear] = useState<{ rows: NearRow[]; radius: number; from: string } | null>(null);
  const [nearMsg, setNearMsg] = useState<string>("");
  const [, tick] = useState(0);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => { tabRef.current = tab; }, [tab]);

  /* --------------------------------------------------------- data load */
  const load = useCallback(async () => {
    const [inc, hs, src] = await Promise.all([
      fetch("/api/incidents").then((r) => r.json() as Promise<FC>),
      fetch("/api/hotspots").then((r) => r.json()).catch(() => ({ hotspots: [] })),
      fetch("/api/sources").then((r) => r.json()).catch(() => ({ sources: [] })),
    ]);
    setData(inc);
    setHotspots(hs.hotspots ?? []);
    setSources(src.sources ?? []);
    setLastSync(new Date().toISOString());
  }, []);

  useEffect(() => {
    load().catch(() => setLive("down"));
    const es = new EventSource("/api/stream");
    let t: ReturnType<typeof setTimeout> | null = null;
    es.addEventListener("ready", () => setLive("live"));
    es.addEventListener("change", () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => void load().catch(() => {}), 600);
    });
    es.onerror = () => setLive("down");
    es.onopen = () => setLive("live");
    const clock = setInterval(() => tick((n) => n + 1), 30_000);
    const poll = setInterval(() => void load().catch(() => {}), 120_000); // safety net if SSE is blocked
    return () => { es.close(); clearInterval(clock); clearInterval(poll); if (t) clearTimeout(t); };
  }, [load]);

  /* -------------------------------------------------------------- map */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const maplibregl = (await import("maplibre-gl")).default;
      if (cancelled || !mapEl.current) return;
      const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const map = new maplibregl.Map({
        container: mapEl.current,
        style: dark ? BASEMAP_DARK : BASEMAP_LIGHT,
        center: NYC_CENTER,
        zoom: 10.3,
        maxBounds: [[NYC_BBOX.west - 0.3, NYC_BBOX.south - 0.2], [NYC_BBOX.east + 0.3, NYC_BBOX.north + 0.2]],
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: false }), "top-right");

      map.on("load", () => {
        map.addSource("incidents", { type: "geojson", data: { type: "FeatureCollection", features: [] }, promoteId: "id" });
        map.addSource("hotspots", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        const isPoly = ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false];
        const isLine = ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false];
        const isPt = ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false];
        const sel: any = ["boolean", ["feature-state", "selected"], false];

        map.addLayer({ id: "hot-fill", type: "fill", source: "hotspots",
          paint: { "fill-color": colorExpr, "fill-opacity": 0.12 } });
        map.addLayer({ id: "hot-line", type: "line", source: "hotspots",
          paint: { "line-color": colorExpr, "line-width": 1.5, "line-dasharray": [2, 1.5] } });
        map.addLayer({ id: "inc-fill", type: "fill", source: "incidents", filter: isPoly as any,
          paint: { "fill-color": colorExpr, "fill-opacity": ["case", sel, 0.3, ["==", ["get", "category"], "weather"], 0.06, 0.18] } });
        map.addLayer({ id: "inc-outline", type: "line", source: "incidents", filter: isPoly as any,
          paint: { "line-color": colorExpr, "line-width": ["case", sel, 2.5, 1] } });
        map.addLayer({ id: "inc-line", type: "line", source: "incidents", filter: isLine as any,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": colorExpr,
            "line-width": ["case", sel, 6, ["interpolate", ["linear"], ["get", "severity"], 1, 1.5, 3, 4]],
            "line-opacity": ["case", sel, 0.95, 0.55],
          } });
        map.addLayer({ id: "inc-pt", type: "circle", source: "incidents", filter: isPt as any,
          paint: {
            "circle-color": colorExpr,
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 10,
              ["+", 2.5, ["get", "severity"], ["case", sel, 3, 0]], 15,
              ["+", 5, ["*", 2, ["get", "severity"]], ["case", sel, 4, 0]]],
            "circle-stroke-color": ["case", sel, "#111", "#fff"],
            "circle-stroke-width": ["case", sel, 2, 1],
            "circle-opacity": ["case", ["==", ["get", "status"], "resolved"], 0.35, 0.9],
          } });

        for (const id of ["inc-pt", "inc-line", "inc-fill"]) {
          map.on("click", id, (e) => {
            const f = e.features?.[0];
            if (f && tabRef.current !== "report") { e.preventDefault(); setSelected(String(f.properties.id)); }
          });
          map.on("mouseenter", id, () => { map.getCanvas().style.cursor = "pointer"; });
          map.on("mouseleave", id, () => { map.getCanvas().style.cursor = ""; });
        }
        map.on("click", (e) => {
          if (tabRef.current === "report") setPending({ lng: e.lngLat.lng, lat: e.lngLat.lat });
          else if (!e.defaultPrevented) setSelected(null);
        });
        const syncView = () => { const b = map.getBounds(); setView([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]); };
        map.on("moveend", syncView);
        syncView();
        setMapReady(true);
      });
    })();
    return () => { cancelled = true; mapRef.current?.remove(); mapRef.current = null; };
  }, []);

  /* Push data + filters into the map whenever they change. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !data) return;
    {
      const visible = data.features.filter((f) => catsOn.has(f.properties.category));
      (map.getSource("incidents") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: visible });
      (map.getSource("hotspots") as GeoJSONSource | undefined)?.setData({
        type: "FeatureCollection",
        features: hotspots.filter((h) => catsOn.has(h.category))
          .map((h) => ({ type: "Feature", geometry: h.area, properties: { category: h.category } })),
      });
    }
  }, [data, hotspots, catsOn, mapReady]);

  /* Selection highlight. */
  const prevSel = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (prevSel.current) map.setFeatureState({ source: "incidents", id: prevSel.current }, { selected: false });
    if (selected) map.setFeatureState({ source: "incidents", id: selected }, { selected: true });
    prevSel.current = selected;
  }, [selected, data, mapReady]);

  /* Pending report pin. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    (async () => {
      const maplibregl = (await import("maplibre-gl")).default;
      if (!pending) { markerRef.current?.remove(); markerRef.current = null; return; }
      if (!markerRef.current) markerRef.current = new maplibregl.Marker({ color: "#155e75" });
      markerRef.current.setLngLat([pending.lng, pending.lat]).addTo(map);
    })();
  }, [pending]);

  /* ----------------------------------------------------------- derived */
  const counts = useMemo(() => {
    const c = Object.fromEntries(ALL_CATS.map((k) => [k, 0])) as Record<Category, number>;
    for (const f of data?.features ?? []) if (f.properties.status === "active") c[f.properties.category]++;
    return c;
  }, [data]);

  const bboxes = useMemo(() => {
    const m = new Map<string, Bbox>();
    for (const f of data?.features ?? []) m.set(f.properties.id, geomBbox(f.geometry));
    return m;
  }, [data]);

  const inView = useMemo(() => (data?.features ?? [])
    .filter((f) => catsOn.has(f.properties.category) && intersects(bboxes.get(f.properties.id)!, view))
    .sort((a, b) => b.properties.severity - a.properties.severity ||
      +new Date(b.properties.updatedAt) - +new Date(a.properties.updatedAt)), [data, catsOn, view, bboxes]);

  const selectedFeature = useMemo(
    () => data?.features.find((f) => f.properties.id === selected) ?? null, [data, selected]);

  const focus = (f: Feature) => {
    setSelected(f.properties.id);
    const b = bboxes.get(f.properties.id);
    const map = mapRef.current;
    if (!b || !map) return;
    const cityWide = b[2] - b[0] > 0.12 || b[3] - b[1] > 0.12;
    if (cityWide) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, maxZoom: 13, duration: 600 });
    else map.easeTo({ center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], zoom: Math.max(map.getZoom(), 14), duration: 600 });
  };

  /* ------------------------------------------------------------ actions */
  const findNear = async (from: "location" | "center") => {
    setNearMsg("Looking…");
    const run = async (lng: number, lat: number, label: string) => {
      const r = await fetch(`/api/incidents/near?lat=${lat}&lng=${lng}&radius=800`).then((x) => x.json());
      setNear({ rows: r.incidents, radius: r.radius, from: label });
      setNearMsg("");
    };
    if (from === "center") {
      const c = mapRef.current?.getCenter() ?? { lng: NYC_CENTER[0], lat: NYC_CENTER[1] };
      return run(c.lng, c.lat, "the map center");
    }
    if (!navigator.geolocation) return setNearMsg("Your browser can't share location. Use the map center instead.");
    navigator.geolocation.getCurrentPosition(
      (p) => { mapRef.current?.easeTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 15 }); void run(p.coords.longitude, p.coords.latitude, "your location"); },
      () => setNearMsg("Location was blocked. Pan the map to your block and use the map center instead."),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const toggleCat = (c: Category) => setCatsOn((s) => {
    const n = new Set(s);
    if (n.has(c)) n.delete(c); else n.add(c);
    return n;
  });

  /* ---------------------------------------------------------------- UI */
  const liveText = live === "live" ? `Live · synced ${ago(lastSync)}` : live === "down" ? "Reconnecting…" : "Connecting…";

  return (
    <div className="app">
      <aside className="side" aria-label="Disruptions">
        <div className="head">
          <span className="eyebrow">New York City · five boroughs</span>
          <h1>NYC Disruption Map</h1>
          <span className="live" data-state={live}><i />{liveText}</span>
        </div>

        <div className="side-scroll">
          <div className="cats" role="group" aria-label="Show categories">
            {ALL_CATS.filter((c) => counts[c] > 0 || ["power", "transit", "water", "heat", "internet"].includes(c)).map((c) => (
              <button key={c} type="button" className="cat" aria-pressed={catsOn.has(c)} onClick={() => toggleCat(c)}
                style={{ ["--c" as any]: CATEGORY_META[c].color }} title={`${catsOn.has(c) ? "Hide" : "Show"} ${CATEGORY_META[c].label}`}>
                <span className="k"><span className="sw" />{CATEGORY_META[c].label}</span>
                <span className="n">{counts[c]}</span>
              </button>
            ))}
          </div>

          {selectedFeature && <Detail f={selectedFeature} onClose={() => setSelected(null)} onChanged={load} />}

          <div className="tabs" role="tablist">
            {(["view", "near", "report"] as Tab[]).map((t) => (
              <button key={t} role="tab" type="button" aria-selected={tab === t}
                onClick={() => { setTab(t); if (t !== "report") setPending(null); }}>
                {t === "view" ? `In view (${inView.length})` : t === "near" ? "Near me" : "Report"}
              </button>
            ))}
          </div>

          {tab === "view" && (
            <>
              {hotspots.filter((h) => catsOn.has(h.category)).length > 0 && (
                <div className="section">
                  <h2>Likely area-wide</h2>
                  {hotspots.filter((h) => catsOn.has(h.category)).slice(0, 5).map((h, i) => (
                    <button key={i} type="button" className="btn" style={{ textAlign: "left", display: "flex", gap: 8, alignItems: "center" }}
                      onClick={() => mapRef.current?.easeTo({ center: h.center.coordinates as [number, number], zoom: 15 })}>
                      <span className="sw" style={{ ["--c" as any]: CATEGORY_META[h.category].color }} />
                      <span>{CATEGORY_META[h.category].label}: {h.incidents} spots, {h.reports} reports clustered</span>
                    </button>
                  ))}
                </div>
              )}
              <ul className="list">
                {inView.slice(0, 200).map((f) => <ListItem key={f.properties.id} f={f} active={f.properties.id === selected} onClick={() => focus(f)} />)}
              </ul>
              {!data && <div className="section hint">Loading incidents…</div>}
              {data && inView.length === 0 && <div className="section hint">Nothing reported in this part of the map. Zoom out or turn categories back on.</div>}
              {inView.length > 200 && <div className="section hint">Showing the 200 most severe. Zoom in to see the rest.</div>}
            </>
          )}

          {tab === "near" && (
            <div className="section">
              <p className="hint" style={{ margin: 0 }}>Active disruptions within 800 m, nearest first.</p>
              <div className="row">
                <button type="button" className="btn primary" onClick={() => findNear("location")}>Use my location</button>
                <button type="button" className="btn" onClick={() => findNear("center")}>Use map center</button>
              </div>
              {nearMsg && <p className="hint" style={{ margin: 0 }}>{nearMsg}</p>}
              {near && (
                near.rows.length === 0
                  ? <p className="okmsg" style={{ margin: 0 }}>Nothing reported within {near.radius} m of {near.from}.</p>
                  : <p className="hint" style={{ margin: 0 }}>{near.rows.length} within {near.radius} m of {near.from}:</p>
              )}
            </div>
          )}
          {tab === "near" && near && near.rows.length > 0 && (
            <ul className="list">
              {near.rows.map((r) => {
                const f = data?.features.find((x) => x.properties.id === r.id);
                return (
                  <ListItem key={r.id} f={f ?? ({ properties: r } as any)} extra={fmtDist(r.distanceM)}
                    active={r.id === selected} onClick={() => (f ? focus(f) : setSelected(r.id))} />
                );
              })}
            </ul>
          )}

          {tab === "report" && <ReportForm pending={pending} onDone={async (id) => { setPending(null); await load(); setSelected(id); setTab("view"); }} />}
        </div>

        <div className="sources" aria-label="Data sources">
          {sources.map((s) => (
            <SourceLine key={s.source} s={s} />
          ))}
        </div>
      </aside>

      <section className="mapwrap" aria-label="Map">
        <div ref={mapEl} className="map" />
        {tab === "report" && (
          <div className="maphint">{pending ? "Pin placed. Fill in the form, or click elsewhere to move it." : "Click the map where the problem is."}</div>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------ pieces */
function ListItem({ f, active, onClick, extra }: { f: Feature; active: boolean; onClick: () => void; extra?: string }) {
  const p = f.properties;
  return (
    <li className="item" aria-current={active} onClick={onClick} tabIndex={0}
      onKeyDown={(e) => { if (e.key === "Enter") onClick(); }}
      style={{ ["--c" as any]: CATEGORY_META[p.category].color, ["--o" as any]: p.status === "resolved" ? 0.35 : 1 }}>
      <span className="bar" />
      <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
        <span className="t">{p.title}</span>
        <span className="m">
          <span className={`tag sev-${p.severity}`}>{p.status === "resolved" ? "Resolved" : SEVERITY_LABEL[p.severity]}</span>
          <span>{SOURCE_META[p.source].short}</span>
          {p.routes?.length > 0 && <span>{p.routes.slice(0, 6).join(" ")}{p.routes.length > 6 ? " …" : ""}</span>}
          {p.affectedCount != null && p.affectedCount > 1 && <span>{p.affectedCount.toLocaleString()} {p.source === "utility" ? "customers" : "reports"}</span>}
          {p.confirmations > 0 && <span>+{p.confirmations} confirmed</span>}
          {extra && <span>{extra}</span>}
          <span>{ago(p.startedAt)}</span>
        </span>
      </div>
    </li>
  );
}

function Detail({ f, onClose, onChanged }: { f: Feature; onClose: () => void; onChanged: () => Promise<void> }) {
  const p = f.properties;
  const [msg, setMsg] = useState("");
  const confirm = async () => {
    setMsg("");
    const r = await fetch(`/api/incidents/${p.id}/confirm`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId: clientId() }),
    });
    setMsg(r.ok ? "Thanks. Your confirmation was added." : "Couldn't add your confirmation.");
    await onChanged();
  };
  return (
    <div className="detail" style={{ ["--c" as any]: CATEGORY_META[p.category].color }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="eyebrow">{CATEGORY_META[p.category].label} · {SOURCE_META[p.source].label}</span>
        <button type="button" className="btn small" onClick={onClose} aria-label="Close details">Close</button>
      </div>
      <h3>{p.title}</h3>
      <div className="row">
        <span className={`tag sev-${p.severity}`}>{p.status === "resolved" ? "Resolved" : SEVERITY_LABEL[p.severity]}</span>
        <span className="hint">Started {ago(p.startedAt)} · updated {ago(p.updatedAt)}</span>
      </div>
      {p.routes?.length > 0 && <div className="hint">Routes: {p.routes.join(", ")}</div>}
      {p.description && <p>{p.description}</p>}
      {p.source === "user" && p.status === "active" && (
        <div className="row">
          <button type="button" className="btn small" onClick={confirm}>Affected here too</button>
          <span className="hint">{p.confirmations + 1} household{p.confirmations ? "s" : ""} reported</span>
        </div>
      )}
      {msg && <span className="okmsg">{msg}</span>}
    </div>
  );
}

function ReportForm({ pending, onDone }: { pending: { lng: number; lat: number } | null; onDone: (id: string) => Promise<void> }) {
  const [category, setCategory] = useState<Category>("power");
  const [severity, setSeverity] = useState(2);
  const [place, setPlace] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pending) return setErr("Click the map to place the pin first.");
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, severity, place, note, lat: pending.lat, lng: pending.lng, clientId: clientId() }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Couldn't post the report.");
      setPlace(""); setNote("");
      await onDone(j.id);
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Couldn't post the report.");
    } finally { setBusy(false); }
  };

  return (
    <form className="report section" onSubmit={submit}>
      <p className="hint" style={{ margin: 0 }}>
        {pending ? `Pin at ${pending.lat.toFixed(5)}, ${pending.lng.toFixed(5)}.` : "Click the map where the problem is."} If a neighbor already reported the
        same thing within 150 m, your report counts as a confirmation of theirs.
      </p>
      <div>
        <label className="l">What's down</label>
        <div className="opts">
          {REPORTABLE.map((c) => (
            <label className="opt" key={c}>
              <input type="radio" name="category" value={c} checked={category === c} onChange={() => setCategory(c)} />
              <span><span className="sw" style={{ ["--c" as any]: CATEGORY_META[c].color }} />{CATEGORY_META[c].label}</span>
            </label>
          ))}
        </div>
      </div>
      <div>
        <label className="l">How bad</label>
        <div className="opts">
          {[[3, "Fully out"], [2, "Partial / intermittent"], [1, "Minor"]].map(([v, l]) => (
            <label className="opt" key={v}>
              <input type="radio" name="severity" checked={severity === v} onChange={() => setSeverity(v as number)} />
              <span>{l}</span>
            </label>
          ))}
        </div>
      </div>
      <div>
        <label className="l" htmlFor="place">Where, in words</label>
        <input id="place" type="text" required minLength={2} maxLength={80} value={place}
          onChange={(e) => setPlace(e.target.value)} placeholder="e.g. Nostrand Ave & Fulton St" />
      </div>
      <div>
        <label className="l" htmlFor="note">Details (optional)</label>
        <textarea id="note" rows={3} maxLength={400} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="When it started, what you see, crews on site…" />
      </div>
      {err && <span className="err">{err}</span>}
      <div className="row">
        <button className="btn primary" type="submit" disabled={busy || !pending}>{busy ? "Posting…" : "Post report"}</button>
      </div>
      <p className="hint" style={{ margin: 0 }}>For downed wires, gas smells or anything dangerous, call 911 or your utility first.</p>
    </form>
  );
}

function SourceLine({ s }: { s: SourceRow }) {
  const stale = s.source !== "user" && (!s.lastOkAt || Date.now() - new Date(s.lastOkAt).getTime() > 15 * 60_000);
  return (
    <>
      <span>{SOURCE_META[s.source]?.short ?? s.source}</span>
      <span className={s.lastError || stale ? "bad" : ""} title={s.lastError ?? undefined}>
        {s.lastError ? `error: ${s.lastError.slice(0, 40)}` : s.source === "user" ? `last report ${ago(s.lastOkAt)}` : `ok ${ago(s.lastOkAt)}`}
      </span>
      <span>{s.activeCount} active</span>
    </>
  );
}
