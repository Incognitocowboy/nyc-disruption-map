---
version: 1
slug: "components-mapapp-tsx"
primary_target: "components/MapApp.tsx"
related_targets: ["components/Subway.tsx","components/Alerts.tsx","app/globals.css"]
---

# NYC Disruption Map — main screen

Scope: the single app screen (map + sheet), all its sub-views. Mode: Operate. Phone-first commuter; first question "is my train okay?". Must stay one tap away: report, subway delays, saved-place alerts, data source health. User asked for simpler and calmer after two re-rolls; chose the category standard at Apple Maps / Weather craft level.

## Direction contract

THESIS: One calm sheet over a quiet map answers "is my train okay?" in one sentence, then lets you drill in. Refuses the dashboard default: no tile grids, no tab row, no footer of feed stats, no map painted end to end with lines and dots.

OWN-WORLD: Apple-Maps-like restraint. System UI type (SF on Apple), neutral grounds following the device's light/dark setting, one system-blue accent for actions, severity colors (orange late, red severe) only on things that are wrong, MTA bullet colors only inside bullets. Translucent sheet over the map, 16px-radius surfaces, hairline separators, drawn SVG icons.

STORY: Opening shows the summary sentence and only the lines that are late; healthy lines collapse into one row. The visitor taps a late line or a station for detail, checks what's near them, reports a problem, or opens alerts — each a pushed view in the same sheet with a back button.

FIRST VIEWPORT: Full-bleed map; on phones a bottom sheet holding: grabber, headline ("Delays on 3 subway lines" / "No subway delays right now") with the Alerts bell (unread badge) on its row, a tappable freshness line with live dot and data-health status ("All sources OK" / "1 source having trouble") that opens Data sources, two action buttons (Report a problem, Near me), then the late-line rows.

Adaptations (cited): the phone sheet opens at half height, not peek, because the first question is answered by the late-line rows and peek would show only the headline (PRODUCT principle 1); peek is used for report mode, where the map must be tappable. Near me replaces a third "Data" button because "Near me" is the commuter's second question (PRODUCT: phone, on the go) and data health stays one tap away as the labelled status line (user answer: must stay one tap away). On desktop the same sheet floats as a 380px card at top-left. Map shows clustered count bubbles, not hundreds of dots; transit lines only for real disruptions.

FORM: category standard (canon), chosen after two re-rolls; seed:c143a9a5d7cd97b4

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
