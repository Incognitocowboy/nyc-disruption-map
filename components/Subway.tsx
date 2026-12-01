"use client";

import { useEffect, useState } from "react";
import { Bullet, clock } from "./ui";

export type Line = { routeId: string; trains: number; matched: number; medianDelayS: number | null;
  p90DelayS: number | null; lateTrains: number; updatedAt: string; color: string | null };
type Arrival = { routeId: string; direction: "N" | "S"; headsign: string | null; arrivalAt: string; delayS: number | null; color: string | null };
export type LineAlert = { id: string; title: string; severity: number; routes: string[]; type: string | null };

export type LineState = {
  line: Line;
  /** severe: suspended or 8+ min late · late: delayed · changed: planned or rerouted service · ok */
  status: "ok" | "changed" | "late" | "severe";
  /** A few words: "About 6 min late", "Part suspended", "Service change", "Running normally". */
  headline: string;
  /** One supporting sentence: the MTA's own words, or what was measured. */
  detail: string;
  minutes: number | null;
  alerts: LineAlert[];
};

const DELAY = /delay|slow|reduced service/i;
const SUSPENDED = /suspend|no service|no trains/i;

/**
 * Folds measured delay and MTA alerts into one verdict per line.
 * Measured: the median train 3+ min behind, or 3+ trains 5+ min late.
 * Alerts are sorted by kind, not just severity: a delay notice means late,
 * a suspension means severe, and planned work or reroutes are a service
 * change, which the rider should know about but isn't "running late".
 */
export function lineStates(lines: Line[], alerts: LineAlert[]): LineState[] {
  return lines.map((line) => {
    const mine = alerts.filter((a) => a.routes.includes(line.routeId) && a.severity >= 2).sort((a, b) => b.severity - a.severity);
    const kind = (a: LineAlert) => a.type ?? a.title;
    const suspension = mine.find((a) => a.severity >= 3 || SUSPENDED.test(kind(a)));
    const delayNotice = mine.find((a) => DELAY.test(kind(a)));
    const change = mine.find((a) => a !== suspension && a !== delayNotice);
    const med = line.matched >= 3 ? line.medianDelayS : null;
    const minutes = med != null ? Math.round(med / 60) : null;
    const measuredLate = (minutes != null && minutes >= 3) || line.lateTrains >= 3;

    let status: LineState["status"] = "ok", headline = "Running normally", detail = `${line.trains} trains running`;
    if (suspension || (minutes != null && minutes >= 8)) {
      status = "severe";
      headline = suspension ? (/part/i.test(kind(suspension)) ? "Part suspended" : "Suspended") : `About ${minutes} min late`;
      detail = suspension ? sentence(suspension.title) : measured(line);
    } else if (measuredLate || delayNotice) {
      status = "late";
      headline = minutes != null && minutes >= 3 ? `About ${minutes} min late` : "Delays";
      detail = delayNotice ? sentence(delayNotice.title) : measured(line);
    } else if (change) {
      status = "changed";
      headline = "Service change";
      detail = sentence(change.title);
    }
    return { line, status, headline, detail, minutes, alerts: mine };
  });
}

const measured = (l: Line) => `${l.lateTrains} of ${l.matched} trains we can measure are 5+ min late`;

/** MTA alert headers start with bullets like "[C][E] trains are…"; keep the first sentence. */
export function sentence(t: string): string {
  const s = t
    .replace(/(?:\[[A-Z0-9]{1,3}\]\s*)+/g, (run) => {
      const ids = [...run.matchAll(/\[([A-Z0-9]{1,3})\]/g)].map((m) => m[1]);
      const list = ids.length > 1 ? `${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}` : ids[0];
      return list + (/\s$/.test(run) ? " " : "");
    })
    .replace(/\s+/g, " ").trim();
  const first = s.split(/(?<=\.)\s/)[0];
  return first.length > 110 ? first.slice(0, 108) + "…" : first;
}

export function delayWords(s: number | null): { text: string; tone: "ok" | "late" | "severe" | "quiet" } {
  if (s == null) return { text: "", tone: "quiet" };
  const m = Math.round(s / 60);
  if (m >= 8) return { text: `${m} min late`, tone: "severe" };
  if (m >= 3) return { text: `${m} min late`, tone: "late" };
  if (m <= -2) return { text: `${-m} min early`, tone: "quiet" };
  return { text: "On time", tone: "ok" };
}

/** Next trains at one station, both directions, refreshed every 30 s. */
export function StationArrivals({ id, onName }: { id: string; onName?: (n: string) => void }) {
  const [data, setData] = useState<{ name: string; arrivals: Arrival[]; updatedAt: string | null } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    setData(null); setErr("");
    const load = () => fetch(`/api/stations/${encodeURIComponent(id)}/arrivals`)
      .then(async (r) => { if (!r.ok) throw new Error((await r.json()).error); return r.json(); })
      .then((d) => { if (alive) { setData(d); onName?.(d.name); } })
      .catch((e) => alive && setErr(e.message || "Couldn't load arrivals."));
    load();
    const t = setInterval(load, 30_000);
    return () => { alive = false; clearInterval(t); };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <p className="note error">{err}</p>;
  if (!data) return <p className="note">Loading arrivals…</p>;
  const now = Date.now();
  const dirs: ["N" | "S", string][] = [["N", "Uptown / northbound"], ["S", "Downtown / southbound"]];
  return (
    <>
      {dirs.map(([d, label]) => {
        const rows = data.arrivals.filter((a) => a.direction === d).slice(0, 5);
        const to = rows.find((r) => r.headsign)?.headsign;
        return (
          <section className="group" key={d}>
            <h3 className="group-title">{label}{to ? ` · to ${to}` : ""}</h3>
            {rows.length === 0 ? <p className="note">No trains predicted in the next hour.</p> : (
              <ul className="list arrivals">
                {rows.map((a, i) => {
                  const mins = Math.max(0, Math.round((new Date(a.arrivalAt).getTime() - now) / 60_000));
                  const dl = delayWords(a.delayS);
                  return (
                    <li key={i}><div className="row">
                      <span className="row-lead"><Bullet route={a.routeId} color={a.color} /></span>
                      <span className="row-text"><span className="row-title num">{mins === 0 ? "Arriving" : `${mins} min`}</span></span>
                      {dl.text && <span className="row-trail" data-tone={dl.tone}>{dl.text}</span>}
                    </div></li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
      {data.updatedAt && <p className="note">Live predictions · updated {clock(data.updatedAt)}</p>}
    </>
  );
}
