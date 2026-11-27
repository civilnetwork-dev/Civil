import { keyframes, style } from "@vanilla-extract/css";

import { blend, GROUND } from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

export const loadingContainer = style(
    blend(GROUND, {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.75rem",
        padding: "1.5rem 2rem",
        position: "fixed",
        inset: 0,
        overflow: "hidden",
        zIndex: 100,
        opacity: 1,
        transition: "opacity 600ms cubic-bezier(0.86, 0, 0.07, 1)",
        transitionDuration: "600ms",
    }),
);

/* -------------------------------------------------------------------- */
/* The mark, arriving                                                    */
/* -------------------------------------------------------------------- */

/**
 * The loading screen is the favicon, animated: the filter's block stands
 * still and traffic runs along the route that bends round it.
 *
 * The nodes are painted **after** the route and **before** the block: paint
 * order, not a clip path or a mask. Each node fades in past the route's
 * bottom-left bend, runs the length of the bottom arm as a basalt silhouette
 * and fades out at its end, which is what "round the block and on" looks
 * like when you draw it.
 *
 * What this replaced, in order: a Lottie canvas playing artwork from the retired
 * design through a WASM player and a network fetch, a strata core log that was
 * on-palette but said nothing about what the app does, and a route arriving
 * through the mouth of the retired lockup's C.
 *
 * Only `transform` and `opacity` animate. Target hardware is low-end school
 * Chromebooks and DESIGN.md permits those two plus `grid-template-rows`:
 * nothing here blurs, blends, or draws to a canvas. `prefers-reduced-motion` is
 * handled globally in `global.css.ts`, which collapses the duration rather than
 * disabling the animation, so this still reaches its final frame.
 *
 * DESIGN.md forbids motion at rest or on a timer. A loader is the explicit
 * exception: progress must be conveyed.
 */
// Traffic leaves the bend and runs out along the route's bottom arm, 4 to
// 15, fading in past the corner and out at the arm's end.
const cross = keyframes({
    "0%": { transform: "translateX(0)", opacity: 0 },
    "14%": { opacity: 1 },
    "86%": { opacity: 1 },
    "100%": { transform: "translateX(9.5px)", opacity: 0 },
});

/** The mark's own 16-unit grid, blown up. */
export const loadingMark = style({
    width: "132px",
    height: "132px",
    display: "block",
    overflow: "visible",
});

export const loadingMarkBlock = style({
    fill: vars.color.firn,
});

/** The route, painted first so the traffic runs over it. */
export const loadingMarkRoute = style({
    fill: vars.color.cobalt,
});

/**
 * The stone is a solid like every glyph: a copy sunk toward basalt sits a
 * fraction down and right of the face, painted after the nodes so the
 * stone's thickness hides the traffic too. Static, so it costs one path.
 */
export const loadingMarkDepth = style({
    fill: `color-mix(in oklab, ${vars.color.firn} 40%, ${vars.color.basalt})`,
    transform: "translate(0.3px, 0.5px)",
});

/**
 * `translateX` values in the keyframes are in the SVG's own user units, not
 * screen pixels: the element sits inside a `viewBox`, so `px` in a transform
 * resolves against the user coordinate system. That is why 9.5 carries a node
 * the length of the route's bottom arm rather than nine screen pixels.
 *
 * Basalt, so each node runs along the cobalt route as a silhouette. Linear, so three
 * staggered nodes read as one steady stream rather than three separate pulses.
 */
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
    fontSize: "0.9rem",
    letterSpacing: "0.01em",
    color: vars.color.firn,
    textAlign: "center",
    minWidth: "260px",
});

export const loadingStatus = style({
    transition: "opacity 400ms cubic-bezier(0.86, 0, 0.07, 1)",
    transitionDuration: "400ms",
});

export const loadingStatusShown = style({ opacity: 1 });
export const loadingStatusHidden = style({ opacity: 0 });
