import { style } from "@vanilla-extract/css";

import {
    blend,
    DATA,
    KEY_ICON,
    MENU_IN,
    RADIUS,
    SHADOW,
    SURFACE,
    FLOW,
} from "./material.css";
import { vars } from "./theme.css";

/** Extension toolbar: icon keys, and a raised popup frame over a white canvas. */

export const bar = style({ ...FLOW, gap: "2px" });

export const extBtn = style(
    blend(KEY_ICON, {
        width: "28px",
        height: "28px",
        padding: "2px",
        selectors: {
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "1px",
            },
        },
    }),
);

export const extIcon = style({
    width: "18px",
    height: "18px",
    objectFit: "contain",
    display: "block",
});

export const extIconFallback = style({
    ...DATA,
    width: "18px",
    height: "18px",
    display: "grid",
    placeItems: "center",
    color: vars.color.snowmelt,
    backgroundColor: SURFACE.raised,
    border: `1px solid ${SURFACE.seamStrong}`,
    borderRadius: RADIUS.chip,
    boxSizing: "border-box",
    fontSize: "11px",
    fontWeight: 600,
    userSelect: "none",
});

export const popup = style({
    position: "fixed",
    zIndex: 99999,
    background: "#fff",
    border: `1px solid ${SURFACE.seamStrong}`,
    borderRadius: RADIUS.panel,
    boxShadow: SHADOW.float,
    overflow: "hidden",
    animation: MENU_IN,
});

export const popupFrame = style({
    display: "block",
    border: "none",
    width: "100%",
    height: "100%",
    background: "#fff",
});
