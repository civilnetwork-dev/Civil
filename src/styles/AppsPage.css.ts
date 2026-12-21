import { style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DATA,
    DUR,
    EASE,
    hitArea,
    KEY_ICON,
    KEY_PRIMARY,
    RADIUS,
    SEAM,
    SURFACE,
    FLOW,
    LEAD_FILL,
} from "./material.css";
import { vars } from "./theme.css";

const focusRing = {
    outline: `2px solid ${vars.color.cobalt}`,
    outlineOffset: "2px",
} as const;

export const addingNote = style({ display: "block", marginTop: "6px" });

export const sectionTitle = style({
    margin: "32px 0 12px",
    fontSize: "14px",
    fontWeight: 650,
    color: vars.color.firn,
});

// The page's one cobalt focal action.
export const randomKey = style(
    blend(KEY_PRIMARY, {
        minHeight: "34px",
        "@media": { "(max-width: 720px)": { minHeight: "44px" } },
    }),
);

/** Seam-divided shelf: tiles are cells split by 1px seams. */
export const shelf = style({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 268px), 1fr))",
    gap: "8px",
});

/** A shelf entry: flat panel cell, raised on hover. */
export const card = style({
    position: "relative",
    backgroundColor: SURFACE.panel,
    border: SEAM,
    borderRadius: RADIUS.panel,
    transition: `background-color ${DUR.instant} ${EASE.out}, border-color ${DUR.instant} ${EASE.out}, transform ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:hover, &:focus-within": {
            backgroundColor: SURFACE.raised,
            borderColor: SURFACE.seamStrong,
        },
        "&:active": { transform: "translateY(1px)" },
    },
});

export const cardOpen = style({
    ...LEAD_FILL,
    gap: "12px",
    width: "100%",
    height: "100%",
    minHeight: "44px",
    padding: "12px 48px 12px 12px",
    border: "none",
    borderRadius: RADIUS.panel,
    background: "none",
    color: "inherit",
    font: "inherit",
    textAlign: "left",
    cursor: "pointer",
    selectors: { "&:focus-visible": { ...focusRing, outlineOffset: "-2px" } },
});

export const cardIcon = style({
    display: "grid",
    placeItems: "center",
    width: "32px",
    height: "32px",
    borderRadius: RADIUS.control,
    backgroundColor: SURFACE.inset,
    border: SEAM,
});

export const cardText = style({
    display: "grid",
    gap: "2px",
    minWidth: 0,
});

export const cardName = style({
    fontSize: "13px",
    fontWeight: 560,
    color: vars.color.firn,
});

export const cardNote = style({
    ...DATA,
    color: vars.color.ash,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

export const pinBtn = style(
    blend(KEY_ICON, {
        position: "absolute",
        top: "50%",
        right: "8px",
        translate: "0 -50%",
        selectors: {
            "&:focus-visible": focusRing,
        },
        "@media": {
            "(max-width: 720px)": { width: "44px", height: "44px" },
        },
    }),
);

export const grid = style({
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(132px, 1fr))",
    gap: "8px",
});

/** Pinned app tile: flat cell, raised on hover, sinks 1px on press. */
export const position = style({
    position: "relative",
    backgroundColor: SURFACE.panel,
    border: SEAM,
    borderRadius: RADIUS.panel,
    transition: `background-color ${DUR.instant} ${EASE.out}, border-color ${DUR.instant} ${EASE.out}, transform ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:hover, &:focus-within": {
            backgroundColor: SURFACE.raised,
            borderColor: SURFACE.seamStrong,
        },
        "&:active": { transform: "translateY(1px)" },
    },
});

export const openBtn = style({
    display: "grid",
    justifyItems: "center",
    gap: "6px",
    width: "100%",
    padding: "18px 12px 16px",
    background: "none",
    border: "none",
    borderRadius: RADIUS.panel,
    cursor: "pointer",
    color: "inherit",
    font: "inherit",
    selectors: { "&:focus-visible": { ...focusRing, outlineOffset: "-2px" } },
});

/** Revealed on tile hover and focus-within, always on touch. */
export const removeBtn = style(
    blend(KEY_ICON, {
        position: "absolute",
        top: "4px",
        right: "4px",
        width: "24px",
        height: "24px",
        opacity: 0,
        pointerEvents: "none",
        transition: `opacity ${DUR.instant} ${EASE.out}, color ${DUR.instant} ${EASE.out}, background-color ${DUR.instant} ${EASE.out}`,
        selectors: {
            "&::after": hitArea(),
            [`${position}:hover &, ${position}:focus-within &`]: {
                opacity: 1,
                pointerEvents: "auto",
            },
            "&:hover, &:focus-visible": {
                color: vars.color.wine,
                backgroundColor: alpha(vars.color.wine, 10),
            },
            "&:focus-visible": focusRing,
        },
        "@media": {
            "(hover: none)": { opacity: 1, pointerEvents: "auto" },
            "(max-width: 720px)": { width: "32px", height: "32px" },
        },
    }),
);

export const iconStage = style({
    display: "grid",
    placeItems: "center",
    width: "44px",
    height: "44px",
    marginBottom: "2px",
    borderRadius: RADIUS.control,
    backgroundColor: SURFACE.inset,
    border: SEAM,
});

export const icon = style({
    width: "28px",
    height: "28px",
    objectFit: "contain",
});

export const iconFallback = style({
    display: "grid",
    placeItems: "center",
    fontWeight: 560,
    fontSize: "18px",
    color: vars.color.snowmelt,
});

export const name = style({
    fontSize: "13px",
    fontWeight: 520,
    color: vars.color.firn,
    textAlign: "center",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "100%",
});

export const empty = style({
    ...FLOW,
    gap: "14px",
    margin: "16px 0 0",
});
