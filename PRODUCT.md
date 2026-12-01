# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary: a New York City commuter on their phone, on the way somewhere, deciding how to travel. Their first question is "is my train okay?"; other disruptions (power, water, heat, street-level problems) matter when they're near where the commuter is or is going.

## Product Purpose

One live map of what's broken in New York City right now. It replaces checking the MTA app, 311, utility maps and social posts separately. Success: within a few seconds of opening it, a commuter knows whether their line is running normally, and if not, how late and where.

## Positioning

Official feeds and neighbor reports fused in one place and updated live: MTA service alerts plus measured train delays (live predictions compared with the timetable), NYC 311 requests rolled up by address, National Weather Service alerts, the DOE ODIN utility outage feed, and neighbor reports that merge into confirmations.

## Operating Context

- Mostly used on a phone, one-handed, often outdoors or underground with patchy signal.
- Data refreshes on its own: subway every 60 s, other feeds every 5–10 min, neighbor reports instantly (Server-Sent Events).
- Desktop use exists (checking before leaving), but phone is the primary scene.

## Capabilities and Constraints

- Subway: per-line delay (median and 90th percentile), trains running and late, next arrivals with delays at every station, "running late" incidents along a line.
- Map incidents by category: power, transit, heat/hot water, water, street lights, traffic signals, gas, internet, cell, weather, other. Severity 1–3 (minor, moderate, severe).
- Near me (800 m), likely area-wide clusters, neighbor reports with "affected here too".
- Accounts by emailed sign-in link; saved places with radius and filters; push notifications and an in-app inbox.
- Data-source freshness and errors are shown to users.
- Must stay one tap away: report a problem, subway delays, saved-place alerts, data source health.
- Utility outages for Con Edison / PSEG LI are not available from a permitted feed; demo outages are labelled `[Demo]`.
- Basemap: OpenFreeMap vector tiles (positron/dark styles) via MapLibre GL.

## Brand Commitments

Name: "NYC Disruption Map". Subway line colors and bullets follow the MTA's published route colors from GTFS. No other brand assets exist.

Standing preference (2026-11-30): simple and calm over themed. After two re-rolls of themed directions the user chose the category standard, built to the craft level of Apple Maps and Apple Weather.

## Evidence on Hand

Live data only. No testimonials, users, or usage numbers exist; none may be invented.

## Product Principles

1. Answer "is my train okay?" first; everything else is secondary until it's near you.
2. Show the state, not the raw feed: summaries and counts before lists of hundreds of items.
3. Honest about freshness and gaps: say when data is stale, missing, or a demo.
4. Phone-first and one-handed; desktop is the same product with more room.

## Accessibility & Inclusion

Subway lines are identified by letter/number, never by color alone. Severity is shown with words as well as color.
