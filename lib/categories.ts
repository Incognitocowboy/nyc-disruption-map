import type { Category, SourceId } from "./types";

export const CATEGORY_META: Record<Category, { label: string; color: string }> = {
  power:          { label: "Power",           color: "#e8a317" },
  transit:        { label: "Transit",         color: "#2a7de1" },
  heat:           { label: "Heat / hot water", color: "#e0533a" },
  water:          { label: "Water",           color: "#14a3c7" },
  streetlight:    { label: "Street lights",   color: "#9b8a2e" },
  traffic_signal: { label: "Traffic signals", color: "#c2417a" },
  gas:            { label: "Gas",             color: "#d9622b" },
  internet:       { label: "Internet",        color: "#8a63d2" },
  cell:           { label: "Cell signal",     color: "#1f9e89" },
  weather:        { label: "Weather",         color: "#6b7f99" },
  other:          { label: "Other",           color: "#7a7f87" },
};

export const SOURCE_META: Record<SourceId, { label: string; short: string }> = {
  mta:     { label: "MTA GTFS-realtime alerts", short: "MTA" },
  mta_rt:  { label: "Subway delays (live trip updates)", short: "Delays" },
  odin:    { label: "DOE ODIN utility outage feed", short: "ODIN" },
  nyc311:  { label: "NYC 311 service requests", short: "311" },
  nws:     { label: "National Weather Service", short: "NWS" },
  utility: { label: "Electric utility (demo fixture)", short: "Utility" },
  user:    { label: "Neighbor reports", short: "Neighbors" },
};

export const SEVERITY_LABEL = ["", "Minor", "Moderate", "Severe"] as const;
