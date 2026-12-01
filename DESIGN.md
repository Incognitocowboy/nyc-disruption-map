---
name: NYC Disruption Map
description: One calm sheet over a quiet map that answers "is my train okay?" first.
colors:
  system-blue: "#007aff"
  system-blue-dark: "#0a84ff"
  accent-ink: "#ffffff"
  late-ink: "#b25000"
  late-ink-dark: "#ffb340"
  late-dot: "#ff9500"
  late-dot-dark: "#ff9f0a"
  severe-ink: "#c4161c"
  severe-ink-dark: "#ff6961"
  severe-dot: "#ff3b30"
  severe-dot-dark: "#ff453a"
  good-ink: "#1f7a3a"
  good-ink-dark: "#30d158"
  good-dot: "#34c759"
  good-dot-dark: "#30d158"
  ground: "#f2f2f7"
  ground-dark: "#000000"
  sheet: "rgba(250, 250, 252, 0.9)"
  sheet-dark: "rgba(28, 28, 30, 0.9)"
  cell: "#ffffff"
  cell-dark: "#2c2c2e"
  ink: "#1c1c1e"
  ink-dark: "#f2f2f7"
  ink-secondary: "#6c6c72"
  ink-secondary-dark: "#a1a1a8"
  hairline: "rgba(60, 60, 67, 0.16)"
  hairline-dark: "rgba(84, 84, 88, 0.55)"
  fill: "rgba(118, 118, 128, 0.12)"
  fill-dark: "rgba(118, 118, 128, 0.24)"
  fill-strong: "rgba(118, 118, 128, 0.2)"
  fill-strong-dark: "rgba(118, 118, 128, 0.36)"
  map-quiet-gray: "#8e8e93"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "26px"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "17px"
    fontWeight: 600
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.4
  row-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 500
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 600
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, SF Pro Text, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 600
rounded:
  pill: "999px"
  surface: "16px"
  control: "12px"
  control-small: "10px"
  inner: "8px"
  express-bullet: "6px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  group: "18px"
components:
  button-primary:
    backgroundColor: "{colors.system-blue}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.row-title}"
    rounded: "{rounded.control}"
    padding: "0 15px"
    height: "40px"
  button-secondary:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 15px"
    height: "40px"
  button-secondary-hover:
    backgroundColor: "{colors.fill-strong}"
  button-small:
    rounded: "{rounded.control-small}"
    padding: "0 12px"
    height: "32px"
  button-plain:
    textColor: "{colors.system-blue}"
    padding: "0 4px"
    height: "36px"
  icon-button:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    size: "36px"
  list-group:
    backgroundColor: "{colors.cell}"
    rounded: "{rounded.surface}"
  list-row:
    typography: "{typography.row-title}"
    padding: "9px 12px"
    height: "50px"
  chip:
    backgroundColor: "{colors.cell}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 12px 0 6px"
    height: "34px"
  chip-selected:
    textColor: "{colors.system-blue}"
  text-field:
    backgroundColor: "{colors.cell}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "11px 12px"
  sheet:
    backgroundColor: "{colors.sheet}"
    rounded: "{rounded.surface}"
---

# Design System: NYC Disruption Map

## Overview

**Creative North Star: "The Quiet Sheet"**

One translucent sheet of grouped lists floats over a quiet, desaturated city map. The sheet answers the commuter's first question in a sentence, then lets them drill in through pushed views with a back button, never tabs. The system is deliberately the platform's own: system type, system neutrals that follow the device's light or dark setting, one system-blue accent for actions. Its personality comes from restraint and finish, built to the craft level of Apple Maps and Apple Weather, not from a theme.

Density is moderate and list-shaped: inset grouped lists on white (or graphite) cells, a 13px secondary label above each group, 50px rows with a leading mark, title, quiet sub-line, trailing value and chevron. Color is spent only where something is wrong: orange for late, red for severe, green for "running normally" only in a status word. MTA route colors live inside the route bullets and nowhere else.

The map is a backdrop, not a dashboard. It shows clustered count bubbles rather than hundreds of dots, paints transit lines only for stopped or badly late service, and uses white or graphite fills with hairline strokes so the sheet stays the place you read.

**Key Characteristics:**
- System UI type (SF on Apple platforms), no web fonts.
- Light and dark follow `prefers-color-scheme`; every token has a dark twin.
- One accent (system blue) for actions, selection, focus, caret and links.
- Severity is always a word plus a color, never color alone.
- Translucent material (blur plus saturate) only on things that float over the map.
- Hairline separators inside groups; surfaces separated by tone, not borders.
- Drawn Lucide icons at a consistent 2.2 to 2.4 stroke.

## Colors

System neutrals with one blue for action and a traffic-light trio reserved for state.

### Primary
- **System Blue** (light #007aff, dark #0a84ff): primary buttons, plain text buttons, the back link, pressed toggle tint, selected chip, focus ring, caret, selection highlight (28% mix), links, the saved-place pin and the report marker on the map.

### Secondary (state colors)
Each state has an ink (text, AA on the cell) and a dot (fills, marks, map paint).
- **Late Amber** (ink #b25000 / dark #ffb340; dot #ff9500 / dark #ff9f0a): late lines, moderate severity, "source having trouble", reconnecting dot.
- **Severe Red** (ink #c4161c / dark #ff6961; dot #ff3b30 / dark #ff453a): severe severity, suspended service, errors, destructive buttons, unread badge, severe cluster ring and transit lines painted on the map.
- **Running Green** (ink #1f7a3a / dark #30d158; dot #34c759 / dark #30d158): "Normal" status pill, resolved tag, live dot, success notes.

### Tertiary (data colors, confined)
- **MTA route colors** (from GTFS, gray #808183 fallback): only as the fill of a route bullet. Dark lettering on N, Q, R, W; white elsewhere.
- **Category colors** (lib/categories.ts: power #e8a317, transit #2a7de1, heat #e0533a, water #14a3c7, street lights #9b8a2e, traffic signals #c2417a, gas #d9622b, internet #8a63d2, cell #1f9e89, weather #6b7f99, other #7a7f87): only as an icon on a 16% tint of itself, as incident dots on the map, and as 12% area fills (4% for weather) with a 50% hairline.

### Neutral
- **Grouped Ground** (#f2f2f7 / #000000): page background and browser theme color.
- **Frosted Sheet** (90% #fafafc / 90% #1c1c1e): the sheet, map hint, map chip and map controls, always with backdrop blur.
- **Cell White** (#ffffff / #2c2c2e): grouped list backgrounds, inputs, unselected chips, the selected segment.
- **Ink** (#1c1c1e / #f2f2f7) and **Secondary Ink** (#6c6c72 / #a1a1a8): primary and secondary text; secondary ink also carries group titles, sub-lines, trailing values, notes and placeholders.
- **Hairline** (16% / 55% gray): separators between rows (inset 52px from the leading edge) and between map control buttons.
- **Fill** and **Fill Strong** (12% / 20% gray; 24% / 36% in dark): secondary button and icon button rest and hover, segmented control track, grabber, scrollbar thumb.

### Named Rules
**The Wrong-Things-Only Rule.** Amber and red appear only on things that are late, failing or severe. A healthy screen is blue, gray and white.

**The Bullet Containment Rule.** MTA route colors fill route bullets and nothing else: no colored text, borders or backgrounds in route colors.

**The Tint-of-Itself Rule.** A colored mark sits on a 12 to 16% mix of its own color (`color-mix(in srgb, X 16%, transparent)`), never on a gray chip.

## Typography

**Display Font:** system UI (-apple-system, SF Pro Text, with Segoe UI, Roboto, Helvetica Neue, Arial fallback)
**Body Font:** the same stack
**Map labels:** Noto Sans Regular / Bold (served with the basemap glyphs)

**Character:** One family, stepped by weight and size like an iOS screen: bold tight headlines, medium row titles, semibold small labels. Numbers that update are tabular.

### Hierarchy
- **Display** (700, 26px, 1.15, -0.02em, balanced): the home headline answer ("Delays on 3 subway lines").
- **Headline** (700, 22px, 1.2, -0.015em, balanced): pushed-view titles under the back link.
- **Title** (600, 17px): empty-state headings.
- **Body** (400, 15px, 1.4; long text 1.5 and max 65ch): base text and incident descriptions.
- **Row Title** (500, 15px): list row titles and buttons (buttons at 600).
- **Label** (600, 13px, secondary ink): group titles, field labels, status pills, the freshness line (400).
- **Caption** (600, 12px): severity tags.
- Back link (500, 16px, blue). Inputs are 16px so phones never zoom on focus.

### Named Rules
**The Sentence Headline Rule.** The top of the sheet is a plain-language answer, not a label. No kicker, eyebrow or section number above it.

**The Tabular Clock Rule.** Minutes, counts and times that tick use `font-variant-numeric: tabular-nums`.

## Layout

Full-bleed map fixed to the viewport (`overflow: clip`) with one sheet of content over it.

- **Phones (below 900px):** a bottom sheet with a 22px grabber and three detents: peek (228px visible, used in report mode so the map is tappable), half (50dvh, the default), full (viewport minus safe-area top minus 40px). Drags follow the finger 1:1 and settle to the detent nearest the velocity-projected position.
- **900px and up:** the same sheet floats as a 384px card, 12px from the top-left, max height viewport minus 24px. Map controls (zoom only, 40px buttons) appear top-right. Map hints center in the space right of the card.
- **Sheet body:** 16px side padding, safe-area bottom plus 24px.
- **Rhythm:** 4 / 8 / 12 / 16px steps inside components; 18px between groups; 14px above the action row and between form fields; 6px from a group title to its list.
- Navigation is a stack: every drill-in replaces sheet content with a back link and headline; "Back to overview" sits at the foot of deep views.

## Elevation & Depth

Two levels only. The map is the floor; everything that floats over it (sheet, map hint, filter chip, map controls) shares one material: 90% neutral with backdrop blur (20 to 28px) and saturate (1.6 to 1.8), plus one soft two-layer shadow. Inside the sheet everything is flat; depth comes from tone (cells on the sheet), not shadow. The selected segment of a segmented control is the one in-sheet lift.

### Shadow Vocabulary
- **Float** (`0 10px 30px rgba(0,0,0,0.12), 0 1px 3px rgba(0,0,0,0.08)`; dark `0 10px 30px rgba(0,0,0,0.5), 0 1px 3px rgba(0,0,0,0.4)`): sheet, map hint, map chip, map control group.
- **Segment** (`0 1px 3px rgba(0,0,0,0.14)`): the selected segment only.

### Named Rules
**The Floats-Over-the-Map Rule.** Blur and shadow belong to surfaces that sit over the map. Nothing inside the sheet gets either.

## Shapes

Continuous soft corners on a small set of radii: 16px for surfaces (sheet, grouped lists; the phone sheet rounds only its top corners), 12px for buttons, inputs and callouts, 10px for small buttons, 8px for inner targets (segments, row buttons, back link, focus ring), full pills for chips, status pills and map hints, circles for icon buttons, category icons, route bullets and dots. Express route bullets are 6px rounded squares, after the MTA's diamond convention. No visible borders on controls; separation is by fill and hairline.

## Components

### Buttons
Tactile and quiet: tinted fills, no borders, a 0.97 press scale.
- **Shape:** gently rounded (12px), 40px tall, 15px side padding, 600 weight, icon plus label with 7px gap.
- **Primary:** system blue fill, white label. One per view, for the main action.
- **Secondary:** 12% gray fill, ink label; hover to 20%.
- **Hover / Focus / Active:** background eases over 150ms; press scales to 0.97 over 100ms; focus is a 2.5px blue outline at 2px offset. Disabled is 40% opacity with no press.
- **Small** (32px, 10px radius, 14px), **Plain** (blue text, no fill), **Danger** (red ink on 16% red tint), **Toggle** (`aria-pressed` turns it blue on a 16% blue tint), **Wide** (full width for form submit).
- **Icon button:** 36px circle on gray fill; carries a red count badge (18px pill, 11px bold white) when there is unread news.

### Chips
- **Style:** 34px pill on cell white, 14px medium, leading category icon.
- **State:** selected chip turns blue text on a 16% blue mix with a 1.5px inset blue ring.

### Cards / Containers (grouped lists)
- **Corner Style:** 16px.
- **Background:** cell white / graphite on the frosted sheet.
- **Shadow Strategy:** none (see Elevation).
- **Border:** none; rows separated by 1px hairlines inset 52px.
- **Internal Padding:** rows 9px by 12px, 50px minimum, 12px gap.
- Never nested; a list is the only container.

### Inputs / Fields
- **Style:** cell fill, no stroke, 12px radius, 11px by 12px padding, 16px text; 13px semibold secondary label above.
- **Focus:** the global blue outline; blue caret.
- **Error:** a red note below the form, written as the problem and the recovery.
- **Segmented control:** 3px gray track, 11px radius; segments 32px, selected segment on cell with the segment shadow.

### Navigation
- **Back link:** blue chevron plus label, 16px medium, 36px target, above a 22px headline.
- No tab bar. The bell icon button and the freshness line are the only entries to Alerts and Data sources from home.

### Route Bullet (signature)
Circle in the route's GTFS color with bold letter or number (56% of size, -0.02em). 26px in rows, 22px in stacks (up to four, then a "+n" label). Express variants are rounded squares. Always carries an accessible "X line" label.

### Status Marks (signature)
- **Severity tag:** 7px dot plus the written word (Minor / Moderate / Severe / Resolved), 12px semibold, in state ink.
- **Status pill:** 13px semibold word on a 14 to 16% tint of the state dot color.
- **Freshness line:** live dot (green live, amber down, gray connecting), "Live · updated 9:41", then source health; amber semibold when a source is failing; tappable to Data sources.

### Map Marks
- **Cluster bubble:** white / graphite circle 13 to 24px by count, 1px gray ring, 2.5px severe ring when it contains a severe item; bold 12px count.
- **Incident dot:** category color, 4.5 / 5.5 / 6.5px by severity, 1.5px ground-colored stroke.
- **Disrupted transit:** severity-colored round-capped line, 1.5 to 3.5px by zoom, 75% opacity; only for stopped or badly late service.

## Do's and Don'ts

### Do:
- **Do** answer the question in the home headline as a sentence, then show only the lines that are late; collapse healthy lines into one "N lines running normally" row.
- **Do** write every severity and status as a word next to its color.
- **Do** keep route colors inside bullets and category colors inside tinted icon circles and map dots.
- **Do** push drill-ins as views in the same sheet with a back link.
- **Do** give every token a dark twin under `prefers-color-scheme: dark`.
- **Do** theme browser surfaces from the palette: blue caret, 28% blue selection, 2.5px blue focus ring, 8px rounded scrollbar thumb, 3px link underline offset.
- **Do** keep sheet motion on one curve (`cubic-bezier(0.32, 0.72, 0, 1)`, 420ms) and drop it under reduced motion.

### Don't:
- **Don't** build tile grids, tab rows, metric heroes or a footer of feed stats.
- **Don't** paint the map end to end with lines and dots; cluster points and draw transit lines only for real disruptions.
- **Don't** use amber or red for anything that is not wrong.
- **Don't** put blur or shadow on anything inside the sheet.
- **Don't** add borders around controls or lists; use fill and hairlines.
- **Don't** put a kicker, eyebrow or section number above a heading.
- **Don't** use emoji or Unicode glyphs as icons; use drawn Lucide icons at 2.2 to 2.4 stroke.
