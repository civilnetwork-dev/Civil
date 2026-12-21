import { globalStyle } from "@vanilla-extract/css";

import { FONT_SANS } from "./schematic.css";
import "./themes/twilight.css";
import { vars } from "./theme.css";

globalStyle("*, *::before, *::after", {
    margin: 0,
    padding: 0,
    boxSizing: "border-box",
});

// Honour the OS "reduce motion" setting rather than flattening every
// transition unconditionally. Durations collapse instead of going to
// `animation: none` so animations still reach their final frame and
// completion handlers still fire.
const STILL = {
    transitionDuration: "0.01ms !important",
    transitionDelay: "0s !important",
    animationDuration: "0.01ms !important",
    animationDelay: "0s !important",
    animationIterationCount: "1 !important",
    scrollBehavior: "auto",
} as const;

globalStyle("*, *::before, *::after", {
    "@media": { "(prefers-reduced-motion: reduce)": STILL },
});

// The same, when the user asks Civil itself to reduce motion (Settings sets
// `data-motion` on every document's root in entry-client.tsx).
globalStyle(
    '[data-motion="reduce"] *, [data-motion="reduce"] *::before, [data-motion="reduce"] *::after',
    STILL,
);

globalStyle("html, body", {
    backgroundColor: vars.color.basalt,
    // Hidden makes body a scroll container and strands the sticky rail above
    // the viewport when a settings link scrolls the document.
    overflowX: "clip",
});

// The app is dark-only; native controls (number spinners, checkboxes, date
// pickers, autofill) follow suit instead of painting light-theme chrome.
globalStyle(":root", { colorScheme: "dark" });

globalStyle("body", {
    fontFamily: FONT_SANS,
    fontSize: "14px",
    color: vars.color.firn,
    lineHeight: 1.5,
    // Recursive's sans: linear, not casual, not mono, unless a recipe asks.
    fontVariationSettings: '"MONO" 0, "CASL" 0',
    WebkitFontSmoothing: "antialiased",
});

globalStyle("::selection", {
    background: vars.color.cobalt,
    color: vars.color.basalt,
});

globalStyle("a", {
    textUnderlineOffset: "3px",
    textDecorationThickness: "1px",
});

globalStyle("input, textarea", { caretColor: vars.color.cobalt });

globalStyle("button, input, textarea, select", {
    fontFamily: "inherit",
});

// No resize grip and no dragging a textarea larger. Its own min-height is its
// resting size, and it grows with whatever is typed or pasted past that.
globalStyle("textarea", { resize: "none", fieldSizing: "content" });

// One keyboard focus ring for the whole app. `:focus-visible` keeps it off
// pointer interactions, so this costs nothing visually for mouse users and
// makes every control reachable without one.
//
// `:where()` drops the specificity to zero, so a component that draws its
// own focus state (a field whose box turns cobalt, a row with its own ring)
// wins regardless of stylesheet order.
globalStyle(":where(*:focus-visible)", {
    outline: `2px solid ${vars.color.cobalt}`,
    outlineOffset: 2,
});

// Scrollbars are a seam you can grab: hairline-thin at rest, ash on hover.
globalStyle("*::-webkit-scrollbar", {
    width: 9,
    height: 9,
});

globalStyle("*::-webkit-scrollbar-track", {
    background: "transparent",
});

globalStyle("*::-webkit-scrollbar-thumb", {
    backgroundColor: vars.color.talus,
    borderRadius: "1px",
    border: "3px solid transparent",
    backgroundClip: "content-box",
});

globalStyle("*::-webkit-scrollbar-thumb:hover", {
    backgroundColor: vars.color.ash,
});

globalStyle("*::-webkit-scrollbar-corner", {
    background: "transparent",
});

globalStyle("*", {
    scrollbarWidth: "thin" as const,
    scrollbarColor: `${vars.color.talus} transparent`,
});
