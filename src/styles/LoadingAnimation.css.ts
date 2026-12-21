import { keyframes, style } from "@vanilla-extract/css";

import { blend, EASE, GROUND } from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

export const loadingContainer = style(
    blend(GROUND, {
        display: "grid",
        placeContent: "center",
        justifyItems: "center",
        gap: "0.85rem",
        padding: "1.5rem 2rem",
        position: "fixed",
        inset: 0,
        overflow: "hidden",
        zIndex: 100,
        opacity: 1,
        transition: `opacity 480ms ${EASE.exit}`,
        transitionDuration: "480ms",
    }),
);

/* -------------------------------------------------------------------- */
/* The Bypass mark, arriving (exact paint order preserved for tests)     */
/* -------------------------------------------------------------------- */

const cross = keyframes({
    "0%": { transform: "translateX(0)", opacity: 0 },
    "14%": { opacity: 1 },
    "86%": { opacity: 1 },
    "100%": { transform: "translateX(9.5px)", opacity: 0 },
});

export const loadingMark = style({
    width: "132px",
    height: "132px",
    display: "block",
    overflow: "visible",
});

export const loadingMarkBlock = style({
    fill: vars.color.firn,
});

export const loadingMarkRoute = style({
    fill: vars.color.cobalt,
});

export const loadingMarkDepth = style({
    fill: `color-mix(in oklab, ${vars.color.firn} 40%, ${vars.color.basalt})`,
    transform: "translate(0.3px, 0.5px)",
});

export const loadingMarkNode = style({
    fill: vars.color.basalt,
    animationName: cross,
    animationDuration: "2.4s",
    animationIterationCount: "infinite",
    animationTimingFunction: "linear",
});

/* -------------------------------------------------------------------- */
/* Status readout                                                        */
/* -------------------------------------------------------------------- */

export const loadingStatusWrapper = style({
    fontFamily: FONT_SANS,
    fontWeight: 500,
    fontSize: "0.85rem",
    letterSpacing: "0.02em",
    color: vars.color.snowmelt,
    textAlign: "center",
    minWidth: "260px",
});

export const loadingStatus = style({
    fontFamily: FONT_SANS,
    transition: `opacity 320ms ${EASE.out}`,
    transitionDuration: "320ms",
});

export const loadingStatusShown = style({ opacity: 1 });
export const loadingStatusHidden = style({ opacity: 0 });
