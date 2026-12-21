# Icons

How Civil icon set built, rules new glyph must follow.
All here = what `src/components/icons/index.tsx`,
`src/styles/icons.css.ts`, `src/components/Specimen.tsx` actually do.

## Why a custom set

App once borrowed from four vendor families (Tabler, Boxicons, Font
Awesome, CG); agreed neither with each other nor product. One set, drawn
on app's own grid, replaced them. `components/icons` = single swap point:
every component imports named glyphs from there, nothing imports icon package.

## The grid

Icons render 13–17px in chrome, 24–36px in specimens. Drawn on **16-unit
grid** so dominant sizes sit near native scale, not 24-unit drawing halved.

- **Grid:** 16 × 16, ink centred on 8,8. `geometry.test.tsx` checks each
  glyph's centre vs own box; only exemption Patreon mark.
- **Line set (2026-11-21):** studied against Lucide and the line sets
  react-icons ships (Feather, Tabler, Heroicons, Phosphor). Kept their
  legibility traits: centreline glyphs, one even stroke (1.5 units =
  Lucide's 2 on 24), ~2.5 units of air each side, few shared primitives.
  Not drawn from Icefield's Kluane theme (owner's call: theme only).
  Civil's own cut: **strokes never touch**. Where a line would meet or
  cross another it stops 2.3 units (half width + visible gap + own cap)
  short of that line's centre, so lines pass each other like traffic
  through a proxy: logo's knockout rule carried over to line work (plus,
  close, sliders, ban, panels, arrow shafts, search handle, lock shackle,
  globe meridian, trash handle, puzzle knob). Square caps, mitred joins
  (split stone, never round). Closed frames carry a quadrant corner at
  top left, the curve of the logo's bend; `IconApps` tiles' inner corners = same quadrants.
  Dots = square chips (zero-length strokes, caps alone).
- **Paths:** strokes set on `<svg>` (`fill="none"`, `stroke-width="1.5"`,
  `stroke-linecap="square"`, `stroke-linejoin="miter"`). Absolute M/L/C/Z
  (arcs as cubics; geometry test reads no arcs). One `<path>` per moving
  part, so gestures move lid, hand, knob alone. Only fills: Patreon mark,
  `IconBookmarkFilled` (own `fill` attribute).
- **Verdicts:** each verdict glyph distinct by shape, not fill: check tile,
  ban, alert, close, socket tile (`IconSpinnerFilled`). Bookmark state reads
  by mass: `IconBookmarkFilled` solid, `IconBookmarkOutline` hollow,
  `IconBookmark` hollow with notch.
- **Colour:** never baked in. Context tints: ash rest, firn hover,
  cobalt active, verdict tone in filter report.
- **Mirrors:** back/forward = one drawing reflected; test enforces.

## Depth: every glyph is a small solid

`icon()` factory draws each glyph three times from one path source, layers
never drift out of register:

1. **Extrusion**: heavier stroke (2.3) in `currentColor` sunk toward
   basalt, offset 0.45 right, 0.7 down: the solid's side.
2. **Rim**: firn-warmed copy at 55%, offset 0.35 left, 0.45 up. Shows
   upper-left edges only, where light comes from.
3. **Face**: glyph stroke in `currentColor` on top.

On glyph hover, control hover, or control keyboard focus, face and rim lift
further 0.35 up-left, extrusion stays; solid deepens (200ms, `EASE.out`, same
arrival curve keys and rows use). Each glyph plays own act once (`gestures`
in `icons.css.ts`) on all three layers together, so solid moves as one
piece. Act = one gesture on one idea, by transform and stroke-dash only (no
`d` morphs since the line set): arrows nudge 2px their way and hold, reload
and clock hand make one full turn, plus and close turn a quarter, ban slash
and link turn half, apps tiles change places a quarter turn round centre,
globe meridian flips through edge-on, shackle lifts, lid tips, puzzle piece
slides out, alert tilts, socket shrinks, bookmark pulls long from top edge,
faders ripple right one after next, panel bar folds toward its edge, dots hop
in turn, out-arrow leaves via its corner and returns via opposite, tick wipes
and redraws (`pathLength="1"`). Every leg runs on travel curve
(`EASE.travel`): slow off mark, docks hard, like seam light; nothing bounces,
wobbles or overshoots. Out-and-back acts travel to 38%, hold to 62%, travel
home. Default 440ms, turns 560–640ms. Hover waits 80ms first, so pointer
crossing toolbar starts nothing. Once started, act plays to end:
`lib/acts.ts` latches `data-act` on glyph at first frame, clears when last
part ends; stylesheet matches latch like hover, so leaving mid-act never
snaps to rest. Every act starts/ends at rest: part shows drawing while
waiting and after end; reduced motion keeps only last frame. Rotations end
on turn mapping glyph onto itself. Reduced-motion users get stationary
glyphs. `glyphMorphs` (Safari SMIL replay) now empty for glyphs; lockup
morphs still use it.

## Specimens: large icons

`Specimen` sets one glyph in mineral tile. Tile = palette tone lit from
upper left, grained, banded down side in same tone sunk toward basalt.
Inside, glyph extrusion and rim hidden; face lit by `#civil-emboss`
(Document.tsx): fractal grain folded into glyph's softened alpha as height
map, specular light upper left, hard basalt drop. Hovering tile, or its
control, tilts it toward reader, lifts glyph on own plane, sweeps sheen
across face.

Tints: `cobalt`, `stone`, `juniper`, `calcite`, `sandstone`, `wine`.
Every tile takes firn glyph: emboss's hard basalt drop draws edge even on
light minerals, where basalt glyph, solid since Stone set, read as black
hole. Each destination keeps mineral everywhere: Apps cobalt, Bookmarks
calcite, History juniper, Extensions sandstone, Filter check stone, Restricted
domains wine. Empty states use stone specimen of page glyph. Specimen
always decorative, labelled in text beside it.

## Adding a glyph

- Draw centrelines on grid above (Affinity Designer, one 160px artboard per
  glyph, grid ×10, each part own layer; keep strokes, don't expand; export
  SVG, divide by 10), 1.5 stroke, square caps, no two strokes touching.
  Name `Icon<Thing>`, export from `components/icons/index.tsx` via
  `icon(name, body)`.
- Give act in `icons.css.ts` `gestures` under its `data-icon` name,
  addressed by path order (`"1"`, `"2"`, …). Animate drawing, never box;
  keyframes start/end at rest. Prefer transform and stroke-dash; a `d`
  morph needs same commands, same order, lands in `glyphMorphs` for Safari
  SMIL replay, and `lib/acts.test.tsx` counts every morph.
- Every icon accepts `size` (number) and `class`, paints with
  `currentColor`. That = whole contract app depends on.

## Wordmark

Civil Proxy lockup (Bypass, owner's pick 2026-11-21: cobalt route, a C
that comes in along top, bends round filter's firn block, runs on past it
along bottom; route keeps one unit clear of block, same pass-by rule as
icons; then CIVIL PROXY in grown Plex Bold caps, X knocked out even-odd)
lives in `components/Wordmark.tsx`, `public/assets/civil-wordmark.*`,
favicon, loader mark. Kit (dark, light, mono lockups and symbols, favicon
tile, PNGs) in `docs/brand/bypass/`. Mark on same 16-unit grid as glyphs:
band 2, gap 1, block 6, outer radius 4; one cell = one favicon pixel, so
16px favicon stays crisp. Favicon = mark on basalt tile (rx 3).

In `Wordmark.tsx` route, block, each letter = own `<path>`, so lockup plays
own act (`Wordmark.css.ts`) on hover/focus: block strains toward bend,
sticks, is shoved 37 units along route's run, ratchets home; route never
moves. Jolt then crosses CIVIL PROXY by each cap's distance from C, feet
kick forward, tops lean back (forward lean fuses tops at I|V and V|I). X
drawn as two bars filled even-odd, so it swings them upright onto each
other, vanishes an instant (A xor A), springs back. Y whips. Hover and
focus wait 120ms; act plays to end through same latch as glyphs, X
replayed as SMIL in Safari. Static copies (`civil-wordmark.*`, favicon)
render same.