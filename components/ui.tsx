"use client";

import {
  ChevronLeft, ChevronRight, CircleAlert, CloudLightning, Droplet, Flame, Lightbulb, Signal,
  Thermometer, TrafficCone, TrainFront, Wifi, Zap, type LucideIcon,
} from "lucide-react";
import { CATEGORY_META } from "@/lib/categories";
import type { Category } from "@/lib/types";

export const CATEGORY_ICON: Record<Category, LucideIcon> = {
  power: Zap, transit: TrainFront, heat: Thermometer, water: Droplet, streetlight: Lightbulb,
  traffic_signal: TrafficCone, gas: Flame, internet: Wifi, cell: Signal, weather: CloudLightning, other: CircleAlert,
};

export const SEVERITY_WORD = ["", "Minor", "Moderate", "Severe"] as const;

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

export const clock = (d: Date | string) =>
  new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function fmtDist(m: number) { return m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`; }

/** A category's icon in a softly tinted circle. */
export function CatIcon({ cat, size = 30 }: { cat: Category; size?: number }) {
  const Icon = CATEGORY_ICON[cat];
  return (
    <span className="caticon" style={{ ["--c" as any]: CATEGORY_META[cat].color, width: size, height: size }} aria-hidden>
      <Icon size={Math.round(size * 0.55)} strokeWidth={2.2} />
    </span>
  );
}

/** Express variants share their local line's bullet letter. */
const bulletText = (r: string) => (r === "6X" ? "6" : r === "7X" ? "7" : r === "FS" || r === "GS" || r === "H" ? "S" : r === "SI" ? "SIR" : r);
const darkText = new Set(["N", "Q", "R", "W"]);

export function Bullet({ route, color, size = 26 }: { route: string; color: string | null; size?: number }) {
  return (
    <span className="bullet" role="img" aria-label={`${route} line`}
      data-express={route.endsWith("X") || undefined}
      style={{ background: color ?? "#808183", color: darkText.has(route) ? "#111" : "#fff", width: size, height: size, fontSize: size * 0.56 }}>
      {bulletText(route)}
    </span>
  );
}

/** Words first, color second: severity is always written out. */
export function SeverityTag({ severity, resolved }: { severity: number; resolved?: boolean }) {
  if (resolved) return <span className="sevtag" data-sev="ok">Resolved</span>;
  return <span className="sevtag" data-sev={severity}>{SEVERITY_WORD[severity]}</span>;
}

/** Header of a pushed view inside the sheet. */
export function ViewHeader({ title, onBack, backLabel = "Back", children }: {
  title: string; onBack: () => void; backLabel?: string; children?: React.ReactNode;
}) {
  return (
    <div className="viewhead">
      <button type="button" className="back" onClick={onBack}><ChevronLeft size={20} strokeWidth={2.4} />{backLabel}</button>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** A tappable row in a grouped list. */
export function Row({ lead, title, sub, trail, onClick, chevron = true }: {
  lead?: React.ReactNode; title: React.ReactNode; sub?: React.ReactNode; trail?: React.ReactNode;
  onClick?: () => void; chevron?: boolean;
}) {
  const inner = (
    <>
      {lead && <span className="row-lead">{lead}</span>}
      <span className="row-text"><span className="row-title">{title}</span>{sub && <span className="row-sub">{sub}</span>}</span>
      {trail != null && <span className="row-trail">{trail}</span>}
      {onClick && chevron && <ChevronRight className="row-chev" size={17} strokeWidth={2.2} aria-hidden />}
    </>
  );
  return onClick
    ? <li><button type="button" className="row" onClick={onClick}>{inner}</button></li>
    : <li><div className="row">{inner}</div></li>;
}
