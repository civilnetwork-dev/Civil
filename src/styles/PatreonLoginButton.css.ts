import { style } from "@vanilla-extract/css";

import {
    blend,
    KEY_QUIET,
    KEY_SECONDARY,
    mix,
    RADIUS,
    SEAM,
    SURFACE,
} from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

const PATREON = "#FF424D";

/** Patreon key: a plain secondary key; the mark alone carries the brand. */
export const button = style(
    blend(KEY_SECONDARY, {
        gap: "8px",
        fontFamily: FONT_SANS,
        selectors: {
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "2px",
            },
        },
    }),
);

export const loggedIn = style({
    display: "inline-grid",
    gridAutoFlow: "column",
    alignItems: "center",
    gap: "8px",
    minHeight: "32px",
    padding: "0 4px 0 8px",
    borderRadius: RADIUS.control,
    backgroundColor: SURFACE.panel,
    border: SEAM,
    color: vars.color.firn,
    fontFamily: FONT_SANS,
    fontSize: "13px",
    userSelect: "none",
});

export const avatar = style({
    width: "20px",
    height: "20px",
    borderRadius: RADIUS.chip,
    objectFit: "cover",
});

export const avatarFallback = style({
    width: "20px",
    height: "20px",
    borderRadius: RADIUS.chip,
    background: mix(PATREON, 55, vars.color.basalt),
    display: "grid",
    placeItems: "center",
    color: vars.color.firn,
    fontSize: "12px",
    fontWeight: 650,
});

export const userName = style({
    color: vars.color.firn,
    maxWidth: "140px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

export const divider = style({
    width: "1px",
    height: "14px",
    backgroundColor: SURFACE.seamStrong,
});

export const signOutBtn = style(
    blend(KEY_QUIET, {
        minHeight: "24px",
        padding: "0 8px",
        color: vars.color.ash,
        fontFamily: FONT_SANS,
        fontSize: "12px",
        selectors: {
            "&:hover:not(:disabled)": { color: vars.color.firn },
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "1px",
            },
        },
    }),
);
