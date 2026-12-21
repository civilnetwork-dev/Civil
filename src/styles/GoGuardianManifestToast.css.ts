import { style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DATA,
    DUR,
    EASE,
    FIELD,
    KEY_ICON,
    KEY_QUIET,
    KEY_SECONDARY,
    MENU_IN,
    RADIUS,
    SEAM,
    SHADOW,
    statusDot,
    SURFACE,
    FLOW,
} from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

const ruleLine = {
    content: '""',
    height: "1px",
    backgroundColor: SURFACE.seam,
} as const;

export const toast = style({
    position: "fixed",
    bottom: "24px",
    right: "24px",
    zIndex: 9999,
    width: "360px",
    maxWidth: "calc(100vw - 48px)",
    padding: "16px",
    display: "grid",
    gap: "12px",
    backgroundColor: SURFACE.raised,
    border: `1px solid ${SURFACE.seamStrong}`,
    borderRadius: RADIUS.panel,
    boxShadow: SHADOW.float,
    animation: MENU_IN,
    fontFamily: FONT_SANS,
});

export const header = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "start",
    gap: "8px",
});

export const titleGroup = style({
    display: "grid",
    gap: "2px",
    minWidth: 0,
    position: "relative",
    selectors: {
        "&::before": {
            ...statusDot(vars.color.cobalt),
            content: '""',
            position: "absolute",
            top: "6px",
            left: 0,
        },
    },
});

export const title = style({
    margin: 0,
    paddingLeft: "14px",
    fontSize: "13px",
    fontWeight: 600,
    color: vars.color.firn,
});

export const districtName = style({
    ...DATA,
    paddingLeft: "14px",
    fontSize: "11.5px",
    color: vars.color.ash,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "260px",
});

export const dismissBtn = style(
    blend(KEY_ICON, {
        width: "28px",
        height: "28px",
        fontSize: "16px",
        selectors: {
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "1px",
            },
        },
    }),
);

export const description = style({
    fontSize: "12.5px",
    color: vars.color.snowmelt,
    lineHeight: 1.5,
    margin: 0,
});

export const dropZone = style({
    border: `1px dashed ${SURFACE.seamStrong}`,
    borderRadius: RADIUS.control,
    padding: "14px 12px",
    textAlign: "center",
    ...DATA,
    fontSize: "12px",
    color: vars.color.snowmelt,
    cursor: "pointer",
    transition: `border-color ${DUR.instant} ${EASE.out}, background-color ${DUR.instant} ${EASE.out}, color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:hover": { borderColor: vars.color.ash },
        "&[data-active='true']": {
            borderColor: vars.color.cobalt,
            backgroundColor: alpha(vars.color.cobalt, 12),
            color: vars.color.firn,
        },
    },
});

// Seam, "or", seam: the pseudo-element seams take the outer tracks.
export const orDivider = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
    alignItems: "center",
    gap: "8px",
    fontSize: "12px",
    color: vars.color.ash,
    "::before": ruleLine,
    "::after": ruleLine,
});

export const textarea = style(
    blend(FIELD, {
        ...DATA,
        width: "100%",
        minHeight: "72px",
        padding: "8px 10px",
        boxSizing: "border-box",
        resize: "vertical",
        fontSize: "12px",
    }),
);

export const actions = style({
    ...FLOW,
    gap: "8px",
    justifyContent: "end",
    paddingTop: "12px",
    borderTop: SEAM,
});

export const cancelBtn = style(blend(KEY_QUIET));

export const submitBtn = style(blend(KEY_SECONDARY));

export const errorText = style({
    fontSize: "12px",
    color: vars.color.wine,
    margin: 0,
});
