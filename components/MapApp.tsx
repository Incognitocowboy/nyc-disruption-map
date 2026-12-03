"use client";

import { Bell, ChevronRight, LocateFixed, Megaphone, X } from "lucide-react";
import type { GeoJSONSource, Map as MlMap, Marker } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CATEGORY_META, SOURCE_META } from "@/lib/categories";
import { NYC_BBOX, NYC_CENTER } from "@/lib/geo";
import type { Category, IncidentProps, SourceId } from "@/lib/types";
import AlertsPanel, { type Me, type Place } from "./Alerts";
import { lineStates, sentence, StationArrivals, type Line, type LineState } from "./Subway";
import { ago, Bullet, CatIcon, clock, fmtDist, Row, SeverityTag, ViewHeader } from "./ui";

type Feature = GeoJSON.Feature<GeoJSON.Geometry, IncidentProps>;
type FC = GeoJSON.FeatureCollection<GeoJSON.Geometry, IncidentProps>;
type Bbox = [number, number, number, number];
type Hotspot = { category: Category; incidents: number; reports: number; severity: number; area: GeoJSON.Geometry; center: GeoJSON.Point };
type SourceRow = { source: SourceId; lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; activeCount: number };
type NearRow = IncidentProps & { distanceM: number };

type View =
  | { kind: "home" } | { kind: "incident"; id: string } | { kind: "station"; id: string; name?: string }
  | { kind: "line"; route: string } | { kind: "lines"; only?: "changed" } | { kind: "category"; cat: Category }
  | { kind: "report" } | { kind: "alerts" } | { kind: "sources" } | { kind: "near" };
type Detent = "peek" | "half" | "full";

const REPORTABLE: Category[] = ["power", "transit", "water", "heat", "gas", "internet", "cell", "streetlight", "traffic_signal", "other"];
const BASEMAP = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
const SEV_COLOR = { light: ["#8e8e93", "#8e8e93", "#ff9500", "#ff3b30"], dark: ["#8e8e93", "#8e8e93", "#ff9f0a", "#ff453a"] };
const TRANSIT_SOURCES = new Set(["mta", "mta_rt"]);

/* ---------------------------------------------------------------- utils */
function geomBbox(g: GeoJSON.Geometry): Bbox {
  const b: Bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c: any): void => {
    if (typeof c[0] === "number") {
      b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]);
    } else c.forEach(walk);
  };
  if (g.type === "GeometryCollection") g.geometries.forEach((x) => { const s = geomBbox(x); walk([[s[0], s[1]], [s[2], s[3]]]); });
  else walk((g as any).coordinates);
  return b;
}

function circle(lng: number, lat: number, r: number): GeoJSON.Polygon {
  const ring: [number, number][] = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * 2 * Math.PI;
    ring.push([lng + (r * Math.cos(a)) / (111_320 * Math.cos((lat * Math.PI) / 180)), lat + (r * Math.sin(a)) / 110_540]);
  }
  return { type: "Polygon", coordinates: [ring] };
}

function clientId(): string {
  try {
    let id = localStorage.getItem("nyc-outage-client");
    if (!id) { id = crypto.randomUUID(); localStorage.setItem("nyc-outage-client", id); }
    return id;
  } catch { return crypto.randomUUID(); }
}

const isTransit = (f: Feature) => TRANSIT_SOURCES.has(f.properties.source);
/** Subway routes share ids with Metro-North ("3", "5"); only trust subway-agency alerts as subway lines. */
const isSubwayAlert = (f: Feature) => f.properties.source === "mta_rt" || (f.properties.agencies ?? []).includes("MTASBWY");
/** Only stopped or badly late service is painted on the map; ordinary delays live in the list. */
const isRealTransitTrouble = (f: Feature) => f.properties.severity >= 3 &&
  (f.properties.source === "mta_rt" || /delay|slow|reduced service|suspend|no service|no trains/i.test(f.properties.alertType ?? f.properties.title));
const isArea = (g: GeoJSON.Geometry) => g.type === "Polygon" || g.type === "MultiPolygon" || g.type === "GeometryCollection";

/* ------------------------------------------------------------ component */
export default function MapApp() {
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const viewRef = useRef<View>({ kind: "home" });
  const darkRef = useRef(false);

  const [data, setData] = useState<FC | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [hotspots, setHotspots] = useState<Hotspot[]>([]);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [live, setLive] = useState<"connecting" | "live" | "down">("connecting");
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [stack, setStack] = useState<View[]>([{ kind: "home" }]);
  const [detent, setDetent] = useState<Detent>("half");
  const [focusCat, setFocusCat] = useState<Category | null>(null);
  const [pending, setPending] = useState<{ lng: number; lat: number } | null>(null);
  const [near, setNear] = useState<{ rows: NearRow[]; radius: number; from: string } | null>(null);
  const [nearMsg, setNearMsg] = useState("");
  const [me, setMe] = useState<Me | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [banner, setBanner] = useState("");
  const [mapReady, setMapReady] = useState(false);
  const [, tick] = useState(0);

  const view = stack[stack.length - 1];
  useEffect(() => { viewRef.current = view; }, [view]);
  const push = useCallback((v: View) => setStack((s) => [...s, v]), []);
  const pop = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const home = useCallback(() => setStack([{ kind: "home" }]), []);

  /* --------------------------------------------------------- data load */
  /**
   * Shared data comes from the CDN cache (refreshed at most every 1–2 minutes), so open tabs
   * don't each query the database. `fresh` skips the cache, used right after the visitor's
   * own report or confirmation so they see it immediately.
   */
  const load = useCallback(async (fresh = false) => {
    const q = fresh ? `?fresh=${Date.now()}` : "";
    const [inc, ln, hs, src] = await Promise.all([
      fetch(`/api/incidents${q}`).then((r) => r.json() as Promise<FC>),
      fetch(`/api/lines${q}`).then((r) => r.json()).catch(() => ({ lines: [] })),
      fetch(`/api/hotspots${q}`).then((r) => r.json()).catch(() => ({ hotspots: [] })),
      fetch(`/api/sources${q}`).then((r) => r.json()).catch(() => ({ sources: [] })),
    ]);
    setData(inc);
    setLines(ln.lines ?? []);
    setHotspots(hs.hotspots ?? []);
    setSources(src.sources ?? []);
    setLastSync(new Date().toISOString());
  }, []);

  /* Live updates and polling run only while the tab is visible: a background tab costs nothing. */
  useEffect(() => {
    let es: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let t: ReturnType<typeof setTimeout> | null = null;
    const start = () => {
      void load().catch(() => setLive("down"));
      es = new EventSource("/api/stream");
      es.addEventListener("ready", () => setLive("live"));
      es.addEventListener("change", () => { if (t) clearTimeout(t); t = setTimeout(() => void load().catch(() => {}), 600); });
      es.onerror = () => setLive("down");
      es.onopen = () => setLive("live");
      poll = setInterval(() => void load().catch(() => {}), 120_000); // safety net if the stream is blocked
    };
    const stop = () => {
      es?.close(); es = null;
      if (poll) clearInterval(poll); poll = null;
      if (t) clearTimeout(t); t = null;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? (es ? null : start()) : stop());
    if (document.visibilityState === "visible") start(); else void load().catch(() => {});
    document.addEventListener("visibilitychange", onVisibility);
    const clockT = setInterval(() => tick((n) => n + 1), 30_000);
    return () => { stop(); clearInterval(clockT); document.removeEventListener("visibilitychange", onVisibility); };
  }, [load]);

  const refreshMe = useCallback(async () => {
    const m: Me = await fetch("/api/me").then((r) => r.json()).catch(() => ({ user: null, unread: 0, vapidPublicKey: null }));
    setMe(m);
    if (m.user) {
      const d = await fetch("/api/places").then((r) => r.json()).catch(() => ({ places: [] }));
      setPlaces(d.places ?? []);
    } else setPlaces([]);
  }, []);

  useEffect(() => {
    void refreshMe();
    const u = new URL(window.location.href);
    const signin = u.searchParams.get("signin");
    const incident = u.searchParams.get("incident");
    if (signin === "ok") { push({ kind: "alerts" }); setBanner("You're signed in. Add a place to start getting alerts."); }
    if (signin === "expired") { push({ kind: "alerts" }); setBanner("That sign-in link expired or was already used. Request a new one."); }
    if (incident) push({ kind: "incident", id: incident });
    if (signin || incident) window.history.replaceState(null, "", "/");
    const t = setInterval(() => void refreshMe(), 120_000);
    return () => clearInterval(t);
  }, [refreshMe, push]);

  /* -------------------------------------------------------------- map */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const maplibregl = (await import("maplibre-gl")).default;
      if (cancelled || !mapEl.current) return;
      const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      darkRef.current = dark;
      const sev = dark ? SEV_COLOR.dark : SEV_COLOR.light;
      const map = new maplibregl.Map({
        container: mapEl.current,
        style: dark ? BASEMAP.dark : BASEMAP.light,
        center: NYC_CENTER, zoom: 10.4,
        maxBounds: [[NYC_BBOX.west - 0.3, NYC_BBOX.south - 0.2], [NYC_BBOX.east + 0.3, NYC_BBOX.north + 0.2]],
        attributionControl: { compact: true },
      });
      mapRef.current = map;
      if (process.env.NODE_ENV !== "production") (window as any).__map = map; // dev-only inspection hook
      if (window.innerWidth >= 900) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

      map.on("load", () => {
        const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
        const catColor: any = ["match", ["get", "category"], ...Object.entries(CATEGORY_META).flatMap(([k, v]) => [k, v.color]), "#8e8e93"];
        const sevColor: any = ["match", ["get", "severity"], 3, sev[3], 2, sev[2], sev[1]];
        map.addSource("areas", { type: "geojson", data: empty });
        map.addSource("transit", { type: "geojson", data: empty });
        map.addSource("points", {
          type: "geojson", data: empty, cluster: true, clusterRadius: 46, clusterMaxZoom: 14,
          clusterProperties: { maxSev: ["max", ["get", "severity"]] },
        });
        map.addSource("selected", { type: "geojson", data: empty });
        map.addSource("places", { type: "geojson", data: empty });
        map.addSource("stations", { type: "geojson", data: "/api/stations" });

        // Outage areas and weather zones: a whisper of fill, a hairline edge.
        map.addLayer({ id: "areas-fill", type: "fill", source: "areas",
          paint: { "fill-color": catColor, "fill-opacity": ["case", ["==", ["get", "category"], "weather"], 0.04, 0.12] } });
        map.addLayer({ id: "areas-line", type: "line", source: "areas", paint: { "line-color": catColor, "line-width": 1, "line-opacity": 0.5 } });
        // Only real transit trouble draws on the map, in severity color.
        map.addLayer({ id: "transit-line", type: "line", source: "transit",
          filter: ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": sevColor, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 14, 3.5], "line-opacity": 0.75 } });
        map.addLayer({ id: "transit-stop", type: "circle", source: "transit", minzoom: 13,
          filter: ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false],
          paint: { "circle-radius": 4, "circle-color": sevColor, "circle-stroke-color": dark ? "#1c1c1e" : "#fff", "circle-stroke-width": 1.5 } });
        map.addLayer({ id: "places-fill", type: "fill", source: "places", paint: { "fill-color": "#0a84ff", "fill-opacity": 0.06 } });
        map.addLayer({ id: "places-line", type: "line", source: "places", paint: { "line-color": "#0a84ff", "line-width": 1.5 } });
        map.addLayer({ id: "stations", type: "circle", source: "stations", minzoom: 13,
          paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 2.5, 16, 5.5], "circle-color": dark ? "#e5e5ea" : "#fff",
            "circle-stroke-color": dark ? "#636366" : "#3a3a3c", "circle-stroke-width": 1.2 } });
        map.addLayer({ id: "station-labels", type: "symbol", source: "stations", minzoom: 14.5,
          layout: { "text-field": ["get", "name"], "text-size": 11, "text-offset": [0, 1], "text-anchor": "top", "text-font": ["Noto Sans Regular"] },
          paint: { "text-color": dark ? "#e5e5ea" : "#3a3a3c", "text-halo-color": dark ? "#1c1c1e" : "#fff", "text-halo-width": 1.2 } });
        // Clusters: neutral count bubbles, ringed by the worst severity inside.
        map.addLayer({ id: "clusters", type: "circle", source: "points", filter: ["has", "point_count"],
          paint: {
            "circle-color": dark ? "#2c2c2e" : "#ffffff",
            "circle-radius": ["step", ["get", "point_count"], 13, 10, 16, 50, 20, 200, 24],
            // Neutral unless something severe is inside: counts inform, they don't alarm.
            "circle-stroke-width": ["case", [">=", ["get", "maxSev"], 3], 2.5, 1],
            "circle-stroke-color": ["case", [">=", ["get", "maxSev"], 3], sev[3], dark ? "rgba(235,235,245,0.3)" : "rgba(60,60,67,0.25)"],
          } });
        map.addLayer({ id: "cluster-count", type: "symbol", source: "points", filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 12, "text-font": ["Noto Sans Bold"], "text-allow-overlap": true },
          paint: { "text-color": dark ? "#f2f2f7" : "#1c1c1e" } });
        map.addLayer({ id: "points", type: "circle", source: "points", filter: ["!", ["has", "point_count"]],
          paint: { "circle-radius": ["match", ["get", "severity"], 3, 6.5, 2, 5.5, 4.5], "circle-color": catColor,
            "circle-stroke-color": dark ? "#1c1c1e" : "#fff", "circle-stroke-width": 1.5 } });
        map.addLayer({ id: "selected-line", type: "line", source: "selected",
          filter: ["match", ["geometry-type"], ["LineString", "MultiLineString", "Polygon", "MultiPolygon"], true, false],
          paint: { "line-color": "#0a84ff", "line-width": 4, "line-opacity": 0.9 } });
        map.addLayer({ id: "selected-pt", type: "circle", source: "selected",
          filter: ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false],
          paint: { "circle-radius": 11, "circle-color": "rgba(10,132,255,0.15)", "circle-stroke-color": "#0a84ff", "circle-stroke-width": 2.5 } });

        const openIncident = (e: any) => {
          const f = e.features?.[0];
          if (!f || viewRef.current.kind === "report") return;
          e.preventDefault();
          setStack((s) => [...s.filter((v) => v.kind !== "incident"), { kind: "incident", id: String(f.properties.id) }]);
        };
        for (const id of ["points", "transit-line", "transit-stop", "areas-fill"]) {
          map.on("click", id, openIncident);
          map.on("mouseenter", id, () => { map.getCanvas().style.cursor = "pointer"; });
          map.on("mouseleave", id, () => { map.getCanvas().style.cursor = ""; });
        }
        map.on("click", "clusters", async (e) => {
          const f = e.features?.[0];
          if (!f) return;
          e.preventDefault();
          const z = await (map.getSource("points") as GeoJSONSource).getClusterExpansionZoom(f.properties.cluster_id);
          map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom: z + 0.3, duration: 450 });
        });
        map.on("mouseenter", "clusters", () => { map.getCanvas().style.cursor = "zoom-in"; });
        map.on("mouseleave", "clusters", () => { map.getCanvas().style.cursor = ""; });
        map.on("click", "stations", (e) => {
          const f = e.features?.[0];
          if (!f || viewRef.current.kind === "report") return;
          e.preventDefault();
          setStack((s) => [...s.filter((v) => v.kind !== "station"), { kind: "station", id: String(f.properties.id), name: String(f.properties.name) }]);
        });
        map.on("mouseenter", "stations", () => { map.getCanvas().style.cursor = "pointer"; });
        map.on("mouseleave", "stations", () => { map.getCanvas().style.cursor = ""; });
        map.on("click", (e) => {
          if (e.defaultPrevented) return;
          if (viewRef.current.kind === "report") { setPending({ lng: e.lngLat.lng, lat: e.lngLat.lat }); setDetent("half"); }
        });
        // On phones the sheet covers the lower half; center the city in what's left.
        if (window.innerWidth < 900) map.setPadding({ top: 0, left: 0, right: 0, bottom: window.innerHeight * 0.45 });
        else map.setPadding({ top: 0, bottom: 0, right: 0, left: 400 });
        setMapReady(true);
      });
    })();
    return () => { cancelled = true; mapRef.current?.remove(); mapRef.current = null; };
  }, []);

  /* Split incidents into what the map draws: areas, transit trouble, clustered points. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !data) return;
    const shown = data.features.filter((f) => f.properties.status === "active" && (!focusCat || f.properties.category === focusCat));
    const areas: Feature[] = [], transit: Feature[] = [], points: Feature[] = [];
    for (const f of shown) {
      // Transit draws only when trains are actually late or stopped. Planned work,
      // detours and stop changes live in the list, not painted across the city.
      if (isTransit(f)) { if (isRealTransitTrouble(f)) transit.push(f); continue; }
      if (isArea(f.geometry)) { areas.push(f); continue; }
      const g = f.geometry;
      const pt: GeoJSON.Point = g.type === "Point" ? g : { type: "Point", coordinates: (g as GeoJSON.MultiPoint).coordinates[0] };
      points.push({ ...f, geometry: pt });
    }
    (map.getSource("areas") as GeoJSONSource).setData({ type: "FeatureCollection", features: areas });
    (map.getSource("transit") as GeoJSONSource).setData({ type: "FeatureCollection", features: transit });
    (map.getSource("points") as GeoJSONSource).setData({ type: "FeatureCollection", features: points });
  }, [data, focusCat, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    (map.getSource("places") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: places.map((p) => ({ type: "Feature", geometry: circle(p.lng, p.lat, p.radiusM), properties: {} })),
    });
  }, [places, mapReady]);

  /* ----------------------------------------------------------- derived */
  const byId = useMemo(() => new Map((data?.features ?? []).map((f) => [f.properties.id, f])), [data]);
  const lineColor = useMemo(() => new Map(lines.map((l) => [l.routeId, l.color])), [lines]);
  const states = useMemo(() => {
    const subway = new Set(lines.map((l) => l.routeId));
    const alerts = (data?.features ?? [])
      .filter((f) => f.properties.source === "mta" && f.properties.status === "active" && isSubwayAlert(f) && f.properties.routes.some((r) => subway.has(r)))
      .map((f) => ({ id: f.properties.id, title: f.properties.title, severity: f.properties.severity, routes: f.properties.routes, type: f.properties.alertType }));
    const order = { severe: 0, late: 1, changed: 2, ok: 3 };
    return lineStates(lines, alerts).sort((a, b) => order[a.status] - order[b.status] || (b.minutes ?? 0) - (a.minutes ?? 0) || a.line.routeId.localeCompare(b.line.routeId));
  }, [lines, data]);
  const late = states.filter((s) => s.status === "late" || s.status === "severe");
  const changed = states.filter((s) => s.status === "changed");
  const okLines = states.filter((s) => s.status === "ok");

  const cityCats = useMemo(() => {
    const c = new Map<Category, { n: number; severe: number }>();
    for (const f of data?.features ?? []) {
      if (f.properties.status !== "active") continue;
      const v = c.get(f.properties.category) ?? { n: 0, severe: 0 };
      v.n++; if (f.properties.severity === 3) v.severe++;
      c.set(f.properties.category, v);
    }
    return [...c.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [data]);

  const sourceTrouble = sources.filter((s) => s.source !== "user" &&
    // Scheduled runs (every 15 min, sometimes late) shouldn't look like an outage.
    (s.lastError || !s.lastOkAt || Date.now() - new Date(s.lastOkAt).getTime() > 45 * 60_000));

  /* Selection follows the open incident. */
  const selected = view.kind === "incident" ? byId.get(view.id) ?? null : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    (map.getSource("selected") as GeoJSONSource).setData({ type: "FeatureCollection", features: selected ? [selected] : [] });
    if (!selected) return;
    const b = geomBbox(selected.geometry);
    const wide = b[2] - b[0] > 0.02 || b[3] - b[1] > 0.02;
    const pad = window.innerWidth >= 900 ? { top: 60, bottom: 60, left: 420, right: 60 } : { top: 60, bottom: window.innerHeight * 0.55, left: 40, right: 40 };
    if (wide) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad, maxZoom: 14, duration: 600 });
    else map.easeTo({ center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], zoom: Math.max(map.getZoom(), 14.5), padding: pad, duration: 600 });
  }, [selected?.properties.id, mapReady]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Report pin. */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    (async () => {
      const maplibregl = (await import("maplibre-gl")).default;
      if (!pending || view.kind !== "report") { markerRef.current?.remove(); markerRef.current = null; return; }
      if (!markerRef.current) markerRef.current = new maplibregl.Marker({ color: "#0a84ff" });
      markerRef.current.setLngLat([pending.lng, pending.lat]).addTo(map);
    })();
  }, [pending, view.kind]);

  // Entering report mode on a phone lowers the sheet so the map can be tapped.
  useEffect(() => { if (view.kind === "report" && !pending) setDetent("peek"); }, [view.kind, pending]);
  // Opening any other view raises a lowered sheet so its content is readable.
  useEffect(() => { if (view.kind !== "report") setDetent((d) => (d === "peek" ? "half" : d)); }, [view]);

  /* ------------------------------------------------------------ actions */
  const findNear = (from: "location" | "center") => {
    setNearMsg("Looking…");
    push({ kind: "near" });
    const run = async (lng: number, lat: number, label: string) => {
      const r = await fetch(`/api/incidents/near?lat=${lat}&lng=${lng}&radius=800`).then((x) => x.json());
      setNear({ rows: r.incidents, radius: r.radius, from: label });
      setNearMsg("");
    };
    if (from === "center") {
      const c = mapRef.current?.getCenter() ?? { lng: NYC_CENTER[0], lat: NYC_CENTER[1] };
      return void run(c.lng, c.lat, "the map center");
    }
    if (!navigator.geolocation) { setNearMsg("This browser can't share your location. Use the map center instead."); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => { mapRef.current?.easeTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 15 }); void run(p.coords.longitude, p.coords.latitude, "you"); },
      () => setNearMsg("Location is off for this site. Move the map to your block and use the map center."),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const flyTo = (lng: number, lat: number) => mapRef.current?.easeTo({ center: [lng, lat], zoom: 14.5, duration: 600 });

  /* ---------------------------------------------------------------- UI */
  // Say how fresh the subway data is, not when this browser last asked: on the free
  // setup the feeds update every ~15 minutes.
  const dataAt = lines[0]?.updatedAt ?? lastSync;
  const liveText = live === "down" ? "Reconnecting…" : live === "connecting" ? "Connecting…" : `Live · data from ${dataAt ? clock(dataAt) : "now"}`;

  return (
    <div className="app">
      <div ref={mapEl} className="map" aria-label="Map of disruptions" role="region" />

      {view.kind === "report" && (
        <div className="maphint">{pending ? "Pin placed. Tap again to move it." : "Tap the map where the problem is"}</div>
      )}
      {focusCat && view.kind !== "report" && (
        <button type="button" className="mapchip" onClick={() => setFocusCat(null)}>
          <CatIcon cat={focusCat} size={20} />Showing {CATEGORY_META[focusCat].label.toLowerCase()} only<X size={16} strokeWidth={2.4} />
        </button>
      )}

      <Sheet detent={detent} setDetent={setDetent}>
        {view.kind === "home" && (
          <>
            <header className="home-head">
              <div className="topline">
                <h1>{!lines.length ? "Checking the subway…" : late.length === 0 ? "No subway delays"
                  : `${late.length} line${late.length > 1 ? "s" : ""} delayed`}</h1>
                <button type="button" className="iconbtn" onClick={() => push({ kind: "alerts" })}
                  aria-label={me?.unread ? `Alerts, ${me.unread} unread` : "Alerts"}>
                  <Bell size={19} strokeWidth={2.2} />{!!me?.unread && <i className="badge">{me.unread}</i>}
                </button>
              </div>
              <button type="button" className="live" data-state={live} data-trouble={sourceTrouble.length > 0 || undefined}
                onClick={() => push({ kind: "sources" })}>
                <i aria-hidden />{liveText}
                <span className="health">{sourceTrouble.length ? `${sourceTrouble.length} source${sourceTrouble.length > 1 ? "s" : ""} having trouble` : "All sources OK"}</span>
                <ChevronRight size={14} strokeWidth={2.4} aria-hidden />
              </button>
              <div className="actions">
                <button type="button" className="btn primary" onClick={() => { setPending(null); push({ kind: "report" }); }}>
                  <Megaphone size={17} strokeWidth={2.3} />Report a problem</button>
                <button type="button" className="btn" onClick={() => findNear("location")}>
                  <LocateFixed size={17} strokeWidth={2.3} />Near me</button>
              </div>
            </header>

            <section className="group">
              <h3 className="group-title">Subway</h3>
              <ul className="list">
                {late.map((s) => <LineRow key={s.line.routeId} s={s} onClick={() => push({ kind: "line", route: s.line.routeId })} />)}
                {changed.length > 0 && (
                  <Row onClick={() => push({ kind: "lines", only: "changed" })}
                    lead={<BulletStack states={changed} />}
                    title={`${changed.length} line${changed.length > 1 ? "s" : ""} with service changes`}
                    sub="Planned work, reroutes and skipped stops" />
                )}
                {okLines.length > 0 && (
                  <Row onClick={() => push({ kind: "lines" })}
                    lead={<BulletStack states={okLines} />}
                    title={late.length || changed.length ? `${okLines.length} lines running normally` : `All ${okLines.length} lines running normally`} />
                )}
              </ul>
              {!lines.length && <p className="note">Live subway data appears within a minute of the worker starting.</p>}
            </section>

            <section className="group">
              <h3 className="group-title">Around the city</h3>
              <ul className="list">
                {cityCats.filter(([c]) => c !== "transit").map(([c, v]) => {
                  const hs = hotspots.filter((h) => h.category === c).length;
                  return (
                    <Row key={c} onClick={() => push({ kind: "category", cat: c })} lead={<CatIcon cat={c} />}
                      title={CATEGORY_META[c].label}
                      sub={hs ? `${hs} likely area-wide` : v.severe ? `${v.severe} severe` : undefined}
                      trail={<span className="num">{v.n}</span>} />
                  );
                })}
                {cityCats.some(([c]) => c === "transit") && (
                  <Row onClick={() => push({ kind: "category", cat: "transit" })} lead={<CatIcon cat="transit" />}
                    title="Service changes" sub="Subway, bus and rail notices"
                    trail={<span className="num">{cityCats.find(([c]) => c === "transit")![1].n}</span>} />
                )}
              </ul>
            </section>
          </>
        )}

        {view.kind === "line" && (() => {
          const s = states.find((x) => x.line.routeId === view.route);
          return (
            <>
              <ViewHeader title={s ? `${s.line.routeId === "SI" ? "Staten Island Railway" : `${s.line.routeId} train`}` : "Line"} onBack={pop}>
                {s && <div className="titlemeta"><Bullet route={s.line.routeId} color={s.line.color} size={30} /><StatusWord s={s} /></div>}
              </ViewHeader>
              {s && (
                <>
                  <section className="group">
                    <ul className="list">
                      <Row title="Typical delay" trail={<span className="num">{s.minutes == null ? "Not enough data" : s.minutes <= 0 ? "On time" : `${s.minutes} min`}</span>} />
                      <Row title="Trains 5+ min late" trail={<span className="num">{s.line.lateTrains} of {s.line.matched || s.line.trains}</span>} />
                      <Row title="Trains running now" trail={<span className="num">{s.line.trains}</span>} />
                    </ul>
                    <p className="note">Measured from live train predictions compared with the timetable · {clock(s.line.updatedAt)}</p>
                  </section>
                  {s.alerts.length > 0 && (
                    <section className="group">
                      <h3 className="group-title">MTA notices</h3>
                      <ul className="list">
                        {s.alerts.map((a) => <Row key={a.id} onClick={() => push({ kind: "incident", id: a.id })} title={sentence(a.title)} sub={<SeverityTag severity={a.severity} />} />)}
                      </ul>
                    </section>
                  )}
                </>
              )}
            </>
          );
        })()}

        {view.kind === "lines" && (
          <>
            <ViewHeader title={view.only === "changed" ? "Service changes" : "All subway lines"} onBack={pop} />
            <section className="group">
              <ul className="list">
                {states.filter((s) => !view.only || s.status === view.only).map((s) => <LineRow key={s.line.routeId} s={s} onClick={() => push({ kind: "line", route: s.line.routeId })} />)}
              </ul>
            </section>
          </>
        )}

        {view.kind === "station" && (
          <>
            <ViewHeader title={view.name ?? "Station"} onBack={pop} />
            <StationArrivals id={view.id} />
          </>
        )}

        {view.kind === "category" && (() => {
          const items = (data?.features ?? []).filter((f) => f.properties.category === view.cat && f.properties.status === "active")
            .sort((a, b) => b.properties.severity - a.properties.severity || +new Date(b.properties.updatedAt) - +new Date(a.properties.updatedAt));
          const hs = hotspots.filter((h) => h.category === view.cat);
          return (
            <>
              <ViewHeader title={view.cat === "transit" ? "Service changes" : CATEGORY_META[view.cat].label} onBack={() => { setFocusCat(null); pop(); }}>
                <button type="button" className="btn small" aria-pressed={focusCat === view.cat}
                  onClick={() => setFocusCat(focusCat === view.cat ? null : view.cat)}>
                  {focusCat === view.cat ? "Show everything on map" : "Show only these on map"}</button>
              </ViewHeader>
              {hs.length > 0 && (
                <section className="group">
                  <h3 className="group-title">Likely area-wide{hs.length > 5 ? ` · top 5 of ${hs.length}` : ""}</h3>
                  <ul className="list">
                    {hs.slice(0, 5).map((h, i) => (
                      <Row key={i} onClick={() => flyTo(h.center.coordinates[0], h.center.coordinates[1])}
                        title={`${h.incidents} nearby reports`} sub={`${h.reports} requests clustered within about 450 m`} />
                    ))}
                  </ul>
                </section>
              )}
              <section className="group">
                <h3 className="group-title">{items.length} active</h3>
                <ul className="list">
                  {items.slice(0, 150).map((f) => <IncidentRow key={f.properties.id} f={f} lineColor={lineColor} onClick={() => push({ kind: "incident", id: f.properties.id })} />)}
                </ul>
                {items.length > 150 && <p className="note">Showing the 150 most serious. Zoom the map to see the rest.</p>}
              </section>
            </>
          );
        })()}

        {view.kind === "incident" && (
          <>
            <ViewHeader title={selected ? (selected.properties.source === "mta" ? sentence(selected.properties.title) : selected.properties.title) : "Not found"} onBack={pop} />
            {selected ? <IncidentDetail f={selected} lineColor={lineColor} onChanged={() => load(true)} />
              : <p className="note">This disruption has been resolved or removed.</p>}
          </>
        )}

        {view.kind === "near" && (
          <>
            <ViewHeader title="Near me" onBack={pop}>
              <button type="button" className="btn small" onClick={() => { pop(); findNear("center"); }}>Use map center instead</button>
            </ViewHeader>
            {nearMsg && <p className="note">{nearMsg}</p>}
            {near && !nearMsg && (
              <section className="group">
                <h3 className="group-title">{near.rows.length ? `${near.rows.length} within ${near.radius} m of ${near.from}` : ""}</h3>
                {near.rows.length === 0 ? <p className="note ok">Nothing reported within {near.radius} m of {near.from}.</p> : (
                  <ul className="list">
                    {near.rows.map((r) => {
                      const f = byId.get(r.id);
                      return f ? <IncidentRow key={r.id} f={f} lineColor={lineColor} extra={fmtDist(r.distanceM)} onClick={() => push({ kind: "incident", id: r.id })} /> : null;
                    })}
                  </ul>
                )}
              </section>
            )}
          </>
        )}

        {view.kind === "report" && (
          <>
            <ViewHeader title="Report a problem" onBack={() => { setPending(null); pop(); }} backLabel="Cancel" />
            <ReportForm pending={pending} onDone={async (id) => { setPending(null); await load(true); setStack([{ kind: "home" }, { kind: "incident", id }]); }} />
          </>
        )}

        {view.kind === "alerts" && (
          <>
            <ViewHeader title="Alerts" onBack={() => { setBanner(""); pop(); }} />
            <AlertsPanel me={me} refreshMe={refreshMe} places={places} onPlacesChange={setPlaces} banner={banner}
              onOpenIncident={(id) => push({ kind: "incident", id })} onFlyTo={flyTo} />
          </>
        )}

        {view.kind === "sources" && (
          <>
            <ViewHeader title="Data sources" onBack={pop} />
            <section className="group">
              <ul className="list">
                {sources.map((s) => {
                  const bad = sourceTrouble.includes(s);
                  return (
                    <Row key={s.source}
                      lead={<i className={`dot ${bad ? "warn" : "good"}`} aria-hidden />}
                      title={SOURCE_META[s.source]?.label ?? s.source}
                      sub={s.source === "user" ? `Last report ${ago(s.lastOkAt)}`
                        : s.lastError ? `Having trouble: ${s.lastError.slice(0, 80)}` : `Updated ${ago(s.lastOkAt)}`}
                      trail={<span className="num">{s.activeCount}</span>} />
                  );
                })}
              </ul>
              <p className="note">When a source has trouble, its last good data stays on the map until it recovers. Electric utility outages are demo data until a licensed feed is connected.</p>
            </section>
          </>
        )}

        {view.kind !== "home" && stack.length > 2 && (
          <button type="button" className="btn plain tohome" onClick={home}>Back to overview</button>
        )}
      </Sheet>
    </div>
  );
}

/* ------------------------------------------------------------ the sheet */
/**
 * Phones: a bottom sheet with three heights (peek, half, full), dragged by
 * its top edge. Wider screens: the same content as a floating panel.
 */
function Sheet({ detent, setDetent, children }: { detent: Detent; setDetent: (d: Detent) => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y0: number; t0: number; base: number } | null>(null);
  const halfRef = useRef(0);

  // The half height ends on a row boundary, so the first view never shows a
  // row cut in two. Re-measured after every render (content changes it).
  useEffect(() => {
    const sheet = ref.current;
    if (!sheet || window.innerWidth >= 900) return;
    const target = window.innerHeight * 0.5;
    const top = sheet.getBoundingClientRect().top;
    let best = 0;
    sheet.querySelectorAll(".sheet-body .list > li, .sheet-body .home-head, .sheet-body .viewhead").forEach((el) => {
      const bottom = el.getBoundingClientRect().bottom - top;
      if (bottom <= target && bottom > best) best = bottom;
    });
    // Exactly the last fitting row's bottom edge: any extra space would reveal the next row's top.
    const half = Math.floor(best > target * 0.6 ? best : target);
    if (half !== halfRef.current) { halfRef.current = half; sheet.style.setProperty("--half", `${half}px`); }
  });

  const offsetFor = (d: Detent) => {
    const h = ref.current?.offsetHeight ?? 0;
    return d === "full" ? 0 : d === "half" ? h - (halfRef.current || window.innerHeight * 0.5) : h - 228;
  };
  const onDown = (e: React.PointerEvent) => {
    if (window.innerWidth >= 900) return;
    drag.current = { y0: e.clientY, t0: performance.now(), base: offsetFor(detent) };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    ref.current!.style.transition = "none";
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current || !ref.current) return;
    const y = Math.max(0, drag.current.base + e.clientY - drag.current.y0);
    ref.current.style.transform = `translateY(${y}px)`;
  };
  const onUp = (e: React.PointerEvent) => {
    if (!drag.current || !ref.current) return;
    const dy = e.clientY - drag.current.y0;
    const v = dy / Math.max(1, performance.now() - drag.current.t0); // px per ms
    const projected = drag.current.base + dy + v * 180;
    drag.current = null;
    ref.current.style.transition = "";
    ref.current.style.transform = "";
    if (Math.abs(dy) < 6) { setDetent(detent === "full" ? "half" : detent === "half" ? "full" : "half"); return; }
    const options: Detent[] = ["full", "half", "peek"];
    setDetent(options.reduce((best, d) => (Math.abs(offsetFor(d) - projected) < Math.abs(offsetFor(best) - projected) ? d : best), "half"));
  };

  return (
    <div ref={ref} className="sheet" data-detent={detent}>
      <div className="grabber" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        role="button" tabIndex={0} aria-label={detent === "full" ? "Lower panel" : "Raise panel"}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setDetent(detent === "full" ? "half" : "full"); } }}>
        <span />
      </div>
      <div className="sheet-body">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------ rows */
function StatusWord({ s }: { s: LineState }) {
  const word = { ok: "Normal", changed: "Service change", late: "Delays", severe: s.headline };
  return <span className="status" data-status={s.status}>{word[s.status]}</span>;
}

/** Up to four bullets, then "+n". */
function BulletStack({ states }: { states: LineState[] }) {
  return (
    <span className="bullets">
      {states.slice(0, 4).map((s) => <Bullet key={s.line.routeId} route={s.line.routeId} color={s.line.color} size={22} />)}
      {states.length > 4 && <span className="more">+{states.length - 4}</span>}
    </span>
  );
}

function LineRow({ s, onClick }: { s: LineState; onClick: () => void }) {
  return (
    <Row onClick={onClick} lead={<Bullet route={s.line.routeId} color={s.line.color} />}
      title={<span className="linehead" data-status={s.status}>{s.headline}</span>}
      sub={s.status === "ok" ? undefined : <span className="clamp">{s.detail}</span>} />
  );
}

function IncidentRow({ f, onClick, extra, lineColor }: { f: Feature; onClick: () => void; extra?: string; lineColor: Map<string, string | null> }) {
  const p = f.properties;
  const subwayRoutes = isSubwayAlert(f) ? p.routes.filter((r) => lineColor.has(r)).slice(0, 3) : [];
  return (
    <Row onClick={onClick}
      lead={subwayRoutes.length ? <span className="bullets">{subwayRoutes.map((r) => <Bullet key={r} route={r} color={lineColor.get(r) ?? null} size={22} />)}</span> : <CatIcon cat={p.category} />}
      title={p.source === "mta" ? sentence(p.title) : p.title}
      sub={<><SeverityTag severity={p.severity} resolved={p.status === "resolved"} /><span>{[extra, SOURCE_META[p.source].short, ago(p.startedAt)].filter(Boolean).join(" · ")}</span></>} />
  );
}

function IncidentDetail({ f, onChanged, lineColor }: { f: Feature; onChanged: () => Promise<void>; lineColor: Map<string, string | null> }) {
  const p = f.properties;
  const [msg, setMsg] = useState("");
  const confirm = async () => {
    setMsg("");
    const r = await fetch(`/api/incidents/${p.id}/confirm`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId: clientId() }),
    });
    setMsg(r.ok ? "Thanks, your confirmation was added." : "Couldn't add your confirmation. Try again.");
    await onChanged();
  };
  const subway = isSubwayAlert(f) ? p.routes.filter((r) => lineColor.has(r)) : [];
  const other = p.routes.filter((r) => !subway.includes(r));
  return (
    <>
      <div className="titlemeta">
        <SeverityTag severity={p.severity} resolved={p.status === "resolved"} />
        <span className="meta">{CATEGORY_META[p.category].label} · {SOURCE_META[p.source].label}</span>
      </div>
      {p.description && <p className="body">{p.description}</p>}
      <section className="group">
        <ul className="list">
          {(subway.length > 0 || other.length > 0) && (
            <Row title="Lines" trail={<span className="bullets wrap">
              {subway.map((r) => <Bullet key={r} route={r} color={lineColor.get(r) ?? null} size={22} />)}
              {other.length > 0 && <span className="num">{other.slice(0, 8).join(", ")}{other.length > 8 ? "…" : ""}</span>}
            </span>} />
          )}
          <Row title="Started" trail={<span className="num">{ago(p.startedAt)}</span>} />
          <Row title="Last updated" trail={<span className="num">{ago(p.updatedAt)}</span>} />
          {p.affectedCount != null && p.affectedCount > 1 && (
            <Row title={p.source === "nyc311" ? "311 requests" : "Customers affected"} trail={<span className="num">{p.affectedCount.toLocaleString()}</span>} />
          )}
          {p.source === "user" && <Row title="Households reporting" trail={<span className="num">{p.confirmations + 1}</span>} />}
        </ul>
      </section>
      {p.source === "user" && p.status === "active" && (
        <div className="actions"><button type="button" className="btn primary wide" onClick={confirm}>I'm affected too</button></div>
      )}
      {msg && <p className="note">{msg}</p>}
    </>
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
    if (!pending) return setErr("Tap the map where the problem is first.");
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/reports", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, severity, place, note, lat: pending.lat, lng: pending.lng, clientId: clientId() }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Couldn't post the report. Try again.");
      setPlace(""); setNote("");
      await onDone(j.id);
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Couldn't post the report. Try again.");
    } finally { setBusy(false); }
  };

  return (
    <form className="form" onSubmit={submit}>
      <p className="note">{pending ? "Pin placed on the map." : "First, tap the map where the problem is."} If a neighbor already reported the same thing close by, yours counts as a confirmation.</p>
      <div className="field"><span>What's not working</span>
        <div className="chips">
          {REPORTABLE.map((c) => (
            <button type="button" key={c} className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
              <CatIcon cat={c} size={20} />{CATEGORY_META[c].label}
            </button>
          ))}
        </div>
      </div>
      <div className="field"><span>How bad</span>
        <div className="segmented" role="radiogroup" aria-label="How bad">
          {[[3, "Fully out"], [2, "On and off"], [1, "Minor"]].map(([v, l]) => (
            <button type="button" key={v} role="radio" aria-checked={severity === v} onClick={() => setSeverity(v as number)}>{l}</button>
          ))}
        </div>
      </div>
      <label className="field"><span>Where</span>
        <input id="place" type="text" required minLength={2} maxLength={80} value={place}
          onChange={(e) => setPlace(e.target.value)} placeholder="Nostrand Ave & Fulton St" /></label>
      <label className="field"><span>Details (optional)</span>
        <textarea id="note" rows={3} maxLength={400} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="When it started, what you see" /></label>
      {err && <p className="note error">{err}</p>}
      <button className="btn primary wide" type="submit" disabled={busy || !pending}>{busy ? "Posting…" : "Post report"}</button>
      <p className="note">For downed wires, a gas smell or anything dangerous, call 911 first.</p>
    </form>
  );
}
