import {
    createVar,
    globalStyle,
    style,
    styleVariants,
} from "@vanilla-extract/css";

import * as layer from "./icons.css";
import { alpha, DUR, EASE, mix, RADIUS } from "./material.css";
import { vars } from "./theme.css";

/**
 * A specimen: one glyph on a flat tile tinted from its page's palette slot.
 * Square-cornered like every panel, a seam-weight border, no tilt and no
 * sheen; it answers a hover by firming its border, nothing more.
 */

const ink = createVar();

export const mount = style({
    display: "inline-grid",
    width: "var(--specimen-size)",
    height: "var(--specimen-size)",
});

export const specimen = style({
    display: "grid",
    placeItems: "center",
    borderRadius: RADIUS.panel,
    backgroundColor: mix(ink, 12, vars.color.basalt),
    border: `1px solid ${alpha(ink, 32)}`,
    color: ink,
    transition: `border-color ${DUR.instant} ${EASE.out}, background-color ${DUR.instant} ${EASE.out}`,
});

export const glyph = style({ display: "block" });

// The icon set's soft rim pass reads as blur at tile sizes; keep the face.
globalStyle(`.${specimen} .${layer.rim}`, { display: "none" });

const HOVER = `.${mount}:hover .${specimen}, :is(a, button):hover .${specimen}, :is(a, button):focus-visible .${specimen}`;
globalStyle(HOVER, {
    borderColor: alpha(ink, 70),
    backgroundColor: mix(ink, 18, vars.color.basalt),
});

/** Kept for callers that mark a resting emblem; the tile no longer animates. */
export const idle = style({});

const tone = (color: string) => ({ vars: { [ink]: color } });

export const tint = styleVariants({
    cobalt: tone(vars.color.cobalt),
    stone: tone(vars.color.ash),
    juniper: tone(vars.color.juniper),
    calcite: tone(vars.color.calcite),
    sandstone: tone(vars.color.sandstone),
    wine: tone(vars.color.wine),
});
