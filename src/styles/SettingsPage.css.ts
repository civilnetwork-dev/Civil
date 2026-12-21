import { globalStyle, style } from "@vanilla-extract/css";

import {
    alpha,
    DATA,
    DUR,
    EASE,
    hitArea,
    PANEL,
    RADIUS,
    SEAM,
    SURFACE,
    FLOW,
} from "./material.css";
import { ANNO } from "./schematic.css";
import { vars } from "./theme.css";

/**
 * Section nav: links sit on one seam. The current or hovered link carries a
 * short cobalt light on that seam (never a bar glued to a box).
 */
// One row that scrolls sideways when the links outgrow it. The seam is an
// inset shadow, not a border, so the scroller never clips the light on it.
export const jump = style({
    ...FLOW,
    gap: "0 4px",
    margin: "0 0 28px",
    boxShadow: `inset 0 -1px 0 ${SURFACE.seam}`,
    overflowX: "auto",
    scrollbarWidth: "none",
    // On a phone the row outgrows the screen: fade its far edge so the
    // links past it read as more to scroll to.
    "@media": {
        "(max-width: 720px)": {
            maskImage: `linear-gradient(to right, ${vars.color.basalt} calc(100% - 32px), transparent)`,
        },
    },
});

globalStyle(`${jump} > a`, {
    position: "relative",
    display: "inline-grid",
    alignItems: "center",
    whiteSpace: "nowrap",
    minHeight: "36px",
    padding: "0 12px",
    border: "none",
    borderRadius: 0,
    backgroundColor: "transparent",
    color: vars.color.snowmelt,
    fontSize: "13px",
    fontWeight: 520,
    textDecoration: "none",
    transition: `color ${DUR.instant} ${EASE.out}`,
});

globalStyle(`${jump} > a::after`, {
    content: '""',
    position: "absolute",
    left: "12px",
    bottom: 0,
    width: 0,
    height: "1px",
    backgroundColor: vars.color.cobalt,
    transition: `width ${DUR.travel} ${EASE.travel}`,
});

globalStyle(
    `${jump} > a:hover, ${jump} > a:focus-visible, ${jump} > a[aria-current]`,
    {
        color: vars.color.firn,
    },
);

globalStyle(
    `${jump} > a:hover::after, ${jump} > a:focus-visible::after, ${jump} > a[aria-current]::after`,
    {
        width: "24px",
    },
);

globalStyle(`${jump} > a:focus-visible`, {
    outline: `2px solid ${vars.color.cobalt}`,
    outlineOffset: "-2px",
});

export const status = style({
    ...ANNO,
    minHeight: "18px",
    margin: "-12px 0 14px",
    selectors: { "&:empty": { minHeight: 0, margin: 0 } },
});

export const section = style({
    marginBottom: "36px",
    scrollMarginTop: "24px",
    selectors: { "&[hidden]": { display: "none" } },
    "@media": {
        "(min-width: 1220px)": {
            display: "grid",
            gridTemplateColumns: "160px minmax(0, 1fr)",
            alignItems: "start",
            gap: "18px",
        },
    },
});

export const sectionTitle = style({
    margin: "0 0 10px",
    fontSize: "16px",
    fontWeight: 600,
    letterSpacing: "-0.01em",
    color: vars.color.firn,
    "@media": {
        "(min-width: 1220px)": {
            position: "sticky",
            top: "24px",
            marginTop: "14px",
        },
    },
});

export const tablet = style({
    ...PANEL,
    gridColumn: 2,
    padding: "2px 18px 6px",
    "@media": { "(max-width: 600px)": { padding: "2px 14px 6px" } },
});

export const summary = style({
    margin: 0,
    padding: "14px 0",
    fontSize: "13px",
    lineHeight: 1.55,
    color: vars.color.snowmelt,
});

/* Storage meter: a plain 6px track; sandstone fill past 80% */

export const meter = style({ padding: "14px 0 6px" });

export const meterLabel = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    gap: "12px",
    margin: "0 0 8px",
    fontSize: "13px",
    color: vars.color.snowmelt,
});

export const meterTrack = style({
    height: "6px",
    borderRadius: RADIUS.chip,
    overflow: "hidden",
    backgroundColor: vars.color.scree,
});

export const meterFill = style({
    height: "100%",
    backgroundColor: vars.color.cobalt,
    transition: `width ${DUR.travel} ${EASE.out}, background-color ${DUR.base} ${EASE.out}`,
    selectors: {
        [`${meterTrack}[data-full] > &`]: {
            backgroundColor: vars.color.sandstone,
        },
    },
});

export const readout = style({
    padding: "14px 0",
    fontSize: "13px",
    lineHeight: 1.55,
    color: vars.color.snowmelt,
    borderTop: SEAM,
});

export const readoutList = style({
    listStyle: "none",
    margin: "8px 0 10px",
    padding: 0,
    display: "grid",
    gap: "4px",
});

export const compare = style({
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    selectors: { "&:empty": { display: "none" } },
});

// Seam dividers between comparison cells, figures in mono.
globalStyle(`${compare} > li`, {
    padding: "0 16px",
    borderLeft: SEAM,
});
globalStyle(`${compare} > li:first-child`, {
    paddingLeft: 0,
    borderLeft: "none",
});

export const readoutName = style({ color: vars.color.firn, fontWeight: 560 });

export const numbers = style({ ...DATA, fontSize: "inherit" });

/* Site rules */

export const rules = style({
    padding: "14px 0",
    borderTop: SEAM,
});

export const rulesLabel = style({
    display: "block",
    fontSize: "13px",
    fontWeight: 560,
    color: vars.color.firn,
});

export const rulesHint = style({
    ...ANNO,
    display: "block",
    marginTop: "2px",
    fontSize: "12.5px",
    lineHeight: 1.5,
});

export const ruleList = style({
    listStyle: "none",
    margin: "10px 0 0",
    padding: 0,
});

// The host takes the row; a per-site method and the remove key follow it.
export const ruleItem = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridAutoFlow: "column",
    gridAutoColumns: "auto",
    alignItems: "center",
    gap: "10px",
    minHeight: "40px",
    selectors: { "& + &": { borderTop: SEAM } },
});

export const ruleHost = style({
    ...DATA,
    minWidth: 0,
    color: vars.color.firn,
    overflowWrap: "anywhere",
});

export const ruleRemove = style({
    position: "relative",
    display: "grid",
    placeItems: "center",
    width: "28px",
    height: "28px",
    padding: 0,
    border: "none",
    borderRadius: RADIUS.control,
    background: "none",
    color: vars.color.ash,
    cursor: "pointer",
    transition: `color ${DUR.instant} ${EASE.out}, background-color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&::after": hitArea(),
        "&:hover": {
            color: vars.color.wine,
            backgroundColor: alpha(vars.color.wine, 12),
        },
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "2px",
        },
    },
});

export const offer = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "10px",
    margin: "12px 0 0",
    fontSize: "13px",
    color: vars.color.snowmelt,
});

export const paste = style({
    display: "grid",
    justifyItems: "start",
    gap: "10px",
    padding: "0 0 14px",
});

// Raised hover tint on rule rows, matching the shared ROW feel.
globalStyle(`${ruleItem}:hover`, { backgroundColor: SURFACE.panel });
