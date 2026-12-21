---
name: Civil Proxy
description: Icefield Console. A dark working surface of graphite panels split by hairline seams, where state travels along the seams as cobalt light, set on the original twelve-colour palette with one Kluane ridge line as the only scenery.
colors:
  basalt: "#0E1119"
  stratum: "#22262F"
  scree: "#2D3039"
  talus: "#434751"
  ash: "#8C919E"
  snowmelt: "#C2C6D2"
  firn: "#EDF1FB"
  cobalt: "#4295E4"
  juniper: "#C3CAA4"
  calcite: "#F2E0C7"
  sandstone: "#E29B69"
  wine: "#C8789B"
typography:
  display:
    fontFamily: Recursive Variable
    fontSize: 48px
    fontWeight: 600
    lineHeight: 1.05
  title:
    fontFamily: Recursive Variable
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.15
  lede:
    fontFamily: Recursive Variable
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: Recursive Variable
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Recursive Variable
    fontSize: 13px
    fontWeight: 500
  head:
    fontFamily: Recursive Variable
    fontSize: 12px
    fontWeight: 650
  data:
    fontFamily: Recursive Variable (MONO 1)
    fontSize: 12.5px
    fontWeight: 450
rounded:
  chip: 2px
  control: 4px
  panel: 6px
spacing:
  small: 8px
  base: 16px
  section: 32px
---
## Overview

Civil Proxy is a simulated browser for students on school-managed Chromebooks. Its pages are working screens: people search, switch tabs, tune a connection and check a filter. The look is **Icefield Console**, a dark-first working surface. Graphite panels tile the screen and persist. Hairline seams divide them instead of shadows. Colour is spent on state, never on decoration. The palette, the dark Icefield theme, the Bypass logo and the `ICONS.md` glyphs carry over unchanged. Everything else (shapes, controls, type and motion) is this system.

Craft bar: the dark developer-console boards in `.impeccable/reference/` (finish level only, not composition), plus Linear and Raycast for density and keyboard feel.

## Signature: seam light

State travels along seams. A short cobalt light segment rides the hairline beside or under whatever is current, and it moves on one axis only:

- **Rail**: the seam between the rail and the page lights beside the current row. Pages are separate documents, so the page being left writes its row to `sessionStorage` (`civil:door-from`) and the next page starts the light there, then lets it travel home (`EASE.travel`, `DUR.travel`).
- **Loading**: while a tab loads, a light segment runs along the seam under the toolbar. When the page commits, it extends to full width and fades.
- **Section nav** in Settings uses the same light on its own seam.

The light is never a bar glued to a rounded box. It lives on a seam line, which is a divider, not a container edge.

## Colors

`src/styles/palette.ts` is the source of truth; components read theme variables from `src/styles/theme.css.ts`. Surfaces come from `SURFACE` in `src/styles/material.css.ts`:

- `ground` basalt: the browser bedrock and page ground.
- `panel` (stratum 40% into basalt): persistent panels, the rail, the toolbar.
- `raised` stratum: menus, popovers, hovered rows, the active tab.
- `inset` basalt: fields and wells sit below the panel.
- `seam` (talus 62% into basalt): every hairline. `seamStrong` talus: hovered and pressed edges.

Text: `firn` primary, `snowmelt` secondary, `ash` muted (the floor; nothing dimmer carries words). `cobalt` marks the primary action, focus, selection and seam light. Cobalt fills always carry `basalt` labels (6.1:1).

Verdicts and states stay redundant across colour, glyph and word: `juniper` allowed and healthy, `calcite` warned, `sandstone` error and degraded, `wine` blocked and destructive, `ash` unknown. A state is a 6px status dot plus a word, or a tinted chip; never colour alone. Root declares `color-scheme: dark`.

## Typography

One family: **Recursive Variable** (`@fontsource-variable/recursive/mono.css`, latin, one 72 KB file). Its `MONO` axis gives a sans (`MONO 0`) and a mono (`MONO 1`) on one skeleton, so data sits on the same rhythm as prose. `FONT_SANS` and `FONT_MONO` in `src/styles/schematic.css.ts` set the family plus `font-variation-settings`.

- Sans for prose, headings, labels and controls.
- Mono only for data: URLs and hostnames, timestamps, counts, versions, latencies, `kbd` hints, storage figures and the `404`. Never for sentences, never as a "technical" costume. Figures are tabular (`font-variant-numeric: tabular-nums`).
- Panel headers: 12px, weight 650, `snowmelt`, sentence case. No uppercase kickers and no eyebrow above any `<h1>`.
- Scale: display 48px (New Tab, `clamp` down to 32px), title 28px, lede 15px, body 14px, label 13px, data 12.5px. Tracking: display -0.03em, title -0.02em, body 0.
- Copy uses periods and commas, never dashes as punctuation.

## Layout

- **Browser chrome** (`BrowserChrome`): tab strip on `ground`; tabs are flat cells divided by seams. The active tab takes `raised` and the seam under it opens, so the tab joins the toolbar. The toolbar is `panel` with a seam under it, which carries the loading light. The omnibox is an `inset` field with mono URLs.
- **AppShell**: every Civil page, New Tab included, sits in the same frame. A 220px `panel` rail on the left (wordmark, destinations, Settings at the foot) and the page beside it. The seam between them carries the seam light. At 720px and below the rail folds into a top bar with a `Pages` key that opens the destinations as a two-column grid.
- **New Tab**: a centred column (heading, search, bookmarks list) and, from 1180px up, a 300px `Connection` panel on the right (method, Wisp version, detected filters, filter check link). The Kluane ridge runs along the foot of the page as one line with a small calcite moon.
- **Interior pages** share `Sheet`, `TitleBlock` and `Rule`: max width 1080px, 32px desktop inset, 16px on phones. Content groups sit in panels or seam-divided lists; never cards inside cards.

## Material and shape

All recipes live in `src/styles/material.css.ts` and spread onto single-class elements with `blend()`. That file is imported only by other `.css.ts` files.

- **Radius**: `RADIUS.chip` 2px, `RADIUS.control` 4px, `RADIUS.panel` 6px. Nothing rounder. Pills are not part of this system.
- **Depth**: one step of surface tone plus a seam. Menus and popovers add one soft shadow with real offset (`SHADOW.float`). No glow, no blur, no `backdrop-filter`.
- **Keys**: `KEY_PRIMARY` (cobalt fill, basalt label), `KEY_SECONDARY` (seam outline, snowmelt label, hover lifts to `raised`), `KEY_QUIET` (no outline until hover), `KEY_ICON` (32px square quiet key), `KEY_DANGER` (dashed wine outline, isolated by space) and `KEY_DANGER_ARMED` (solid wine fill once armed; its label says what the second press removes). Hover answers in 90ms; press sinks 1px.
- **Fields**: `FIELD` is an `inset` well with a seam border; focus turns the border cobalt with a 1px cobalt inner line. No second ring on the nested `<input>`.
- **Chips**: `CHIP` square-cornered 2px filter chips; pressed chips fill with a cobalt tint and cobalt border.
- **Switches**: a 34x18 track with a square 12px thumb, `scree` off, `cobalt` on, thumb travels on `EASE.travel`.
- **Rows**: lists are seam-divided rows (`ROW`) that tint to `raised` on hover. Tables use mono figures right-aligned.
- **Menus**: `MENU` is a `raised` panel with a seam border and `SHADOW.float`; it opens with `MENU_IN`, a 4px drop plus fade on `EASE.out`.

## Motion

Curves (`EASE`): `out` cubic-bezier(0.22, 1, 0.36, 1) for arrivals; `travel` cubic-bezier(0.6, 0, 0.15, 1) for anything moving along one axis (seam light, switch thumbs, tab inserts), slow off the mark and docking hard; `exit` cubic-bezier(0.4, 0, 1, 1) for leaving, always faster than arriving. Durations (`DUR`): `instant` 90ms, `quick` 140ms, `base` 200ms, `travel` 360ms, `draw` 1400ms.

- One authored moment per page: page content arrives with `ARRIVE` (8px rise and fade on `EASE.out`, 40ms steps, capped at the fifth child). New Tab's ridge line draws itself once on load (`stroke-dashoffset`, `DUR.draw`).
- Tab loading uses the Bypass route as its loader: the logo's C path with a light dash running round it (`RouteLoader`).
- Only transform, opacity, stroke-dashoffset and small clip-paths animate. Nothing tilts or bounces.
- `prefers-reduced-motion` and `[data-motion="reduce"]` collapse every duration in `global.css.ts`; the seam light snaps and the ridge appears drawn.

## Do and don't

- Keep the twelve-slot palette, the dark Icefield theme, the Bypass logo and every `ICONS.md` glyph unchanged.
- Keep visible keyboard focus everywhere (2px cobalt outline, 2px offset), AA contrast, accessible names, and 24px minimum hit areas (44px for touch rows).
- Theme the browser's own surfaces: selection, caret (`caret-color: cobalt`), scrollbars, focus rings and tabular numerals.
- Spread recipes with `blend()`; never compose recipes as class arrays. Never export bare functions from `.css.ts` files that components import.
- No hatching, grain, corner ticks, gradients on text, glass, glow, offset block shadows, one-sided bars on boxes, eyebrows over headings, or pills.
- In Solid 2 `onSettled` callbacks, return cleanup functions instead of calling `onCleanup` inside.
