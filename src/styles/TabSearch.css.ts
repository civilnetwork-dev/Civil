import { keyframes, style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DATA,
    DUR,
    EASE,
    FIELD,
    MENU,
    MENU_ITEM,
    RADIUS,
    SEAM,
    SURFACE,
    FLOW,
    LEAD_FILL,
} from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

/** Tab switcher: a MENU panel with a FIELD on top and MENU_ITEM results. */

const backdropIn = keyframes({
    from: { opacity: 0 },
    to: { opacity: 1 },
});

const backdropOut = keyframes({
    from: { opacity: 1 },
    to: { opacity: 0 },
});

const panelOut = keyframes({
    from: { opacity: 1, transform: "translate3d(0, 0, 0)" },
    to: { opacity: 0, transform: "translate3d(0, -4px, 0)" },
});

const EXIT = `${DUR.instant} ${EASE.exit} forwards`;

export const backdrop = style({
    position: "fixed",
    inset: 0,
    zIndex: 10000,
    background: alpha(vars.color.basalt, 70),
    display: "grid",
    alignContent: "start",
    justifyContent: "center",
    paddingTop: "14vh",
    animation: `${backdropIn} ${DUR.quick} ${EASE.out} both`,
});

export const backdropLeaving = style({
    animation: `${backdropOut} ${EXIT}`,
});

export const panel = style(
    blend(MENU, {
        position: "relative",
        width: "min(588px, 92vw)",
        padding: 0,
        overflow: "hidden",
        display: "grid",
    }),
);

export const panelLeaving = style({
    animation: `${panelOut} ${EXIT}`,
});

export const inputRow = style(
    blend(FIELD, LEAD_FILL, {
        gap: "10px",
        margin: "8px",
        minHeight: "40px",
        padding: "0 12px",
    }),
);

export const searchIcon = style({
    color: vars.color.ash,
    display: "grid",
    placeItems: "center",
    selectors: {
        [`${inputRow}:focus-within &`]: { color: vars.color.cobalt },
    },
});

export const input = style({
    minWidth: 0,
    background: "transparent",
    border: "none",
    outline: "none",
    color: vars.color.firn,
    fontSize: "14px",
    fontFamily: FONT_SANS,
    caretColor: vars.color.cobalt,
    selectors: {
        "&:focus-visible": { outline: "none" },
        "&::placeholder": { color: vars.color.ash },
        "&::selection": { background: alpha(vars.color.cobalt, 28) },
    },
});

export const hint = style({
    ...DATA,
    color: vars.color.ash,
});

export const results = style({
    overflowY: "auto",
    maxHeight: "360px",
    padding: "0 4px 4px",
    display: "grid",
    gap: "1px",
    selectors: {
        "&:empty": { display: "none" },
    },
});

export const resultItem = style(
    blend(MENU_ITEM, LEAD_FILL, {
        minHeight: "40px",
        padding: "4px 10px",
    }),
);

export const resultItemActive = style({
    backgroundColor: alpha(vars.color.cobalt, 14),
    color: vars.color.firn,
    selectors: {
        "&:hover": { backgroundColor: alpha(vars.color.cobalt, 18) },
    },
});

export const resultItemCurrent = style({
    boxShadow: `inset 0 0 0 1px ${SURFACE.seamStrong}`,
});

export const favicon = style({
    width: "16px",
    height: "16px",
    objectFit: "contain",
});

export const faviconFallback = style({
    width: "16px",
    height: "16px",
    display: "grid",
    placeItems: "center",
    color: vars.color.ash,
});

export const resultText = style({
    minWidth: 0,
    display: "grid",
    gap: "1px",
});

export const resultTitle = style({
    fontSize: "13px",
    fontWeight: 500,
    color: vars.color.firn,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontFamily: FONT_SANS,
});

export const resultUrl = style({
    ...DATA,
    fontSize: "11.5px",
    color: vars.color.ash,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

export const matchMark = style({
    color: vars.color.cobalt,
    fontWeight: 600,
    background: "none",
});

export const tabBadge = style({
    ...DATA,
    fontSize: "11px",
    padding: "1px 6px",
    border: SEAM,
    borderRadius: RADIUS.chip,
    color: vars.color.snowmelt,
});

export const emptyState = style({
    padding: "24px 16px",
    textAlign: "center",
    color: vars.color.ash,
    fontSize: "13px",
    fontFamily: FONT_SANS,
});

export const footer = style({
    ...FLOW,
    justifyContent: "end",
    gap: "16px",
    padding: "8px 12px",
    borderTop: SEAM,
});

export const footerKey = style({
    display: "inline-grid",
    gridAutoFlow: "column",
    alignItems: "center",
    gap: "6px",
    fontSize: "12px",
    color: vars.color.ash,
    fontFamily: FONT_SANS,
});

export const kbd = style({
    ...DATA,
    display: "inline-grid",
    placeItems: "center",
    minWidth: "20px",
    padding: "0 5px",
    fontSize: "11.5px",
    color: vars.color.snowmelt,
    lineHeight: 1.6,
    border: `1px solid ${SURFACE.seamStrong}`,
    borderRadius: RADIUS.chip,
});
