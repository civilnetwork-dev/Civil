import { style, styleVariants } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DATA,
    DUR,
    EASE,
    hitArea,
    KEY_DANGER,
    KEY_DANGER_ARMED,
    KEY_ICON,
    KEY_SECONDARY,
    PANEL,
    RADIUS,
    ROW,
    SEAM,
    statusDot,
    SURFACE,
    FLOW,
} from "./material.css";
import { ANNO, FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

const focusRing = {
    outline: `2px solid ${vars.color.cobalt}`,
    outlineOffset: "2px",
} as const;

/* Title block actions */

export const titleActions = style({ ...FLOW, gap: "8px" });

const tall = { "@media": { "(max-width: 720px)": { minHeight: "44px" } } };

export const textBtn = style(
    blend(KEY_SECONDARY, {
        selectors: { "&:focus-visible": focusRing },
        ...tall,
    }),
);

/* Intake: dashed drop zone, cobalt while dragging over */

// Label, source field, Install and Upload; on a phone the label and the field
// each take a line, and the two keys share the last one.
export const intake = style({
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr) auto auto",
    alignItems: "center",
    gap: "12px",
    "@media": {
        "(max-width: 720px)": {
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
        },
    },
    margin: "20px 0 8px",
    padding: "12px 16px",
    border: `1px dashed ${SURFACE.seamStrong}`,
    borderRadius: RADIUS.panel,
    transition: `background-color ${DUR.instant} ${EASE.out}, border-color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:focus-within": {
            borderColor: vars.color.cobalt,
            backgroundColor: alpha(vars.color.cobalt, 8),
        },
    },
});

export const intakeLabel = style({
    ...ANNO,
    whiteSpace: "nowrap",
    "@media": { "(max-width: 720px)": { gridColumn: "1 / -1" } },
});

export const intakeInput = style({
    minWidth: 0,
    "@media": { "(max-width: 720px)": { gridColumn: "1 / -1" } },
    minHeight: "32px",
    border: "none",
    background: "transparent",
    outline: "none",
    color: vars.color.firn,
    fontFamily: FONT_SANS,
    fontSize: "13px",
    caretColor: vars.color.cobalt,
    selectors: {
        "&::placeholder": { color: vars.color.ash, opacity: 1 },
        "&:focus-visible": { outline: "none" },
    },
});

export const uploadLabel = style(
    blend(KEY_SECONDARY, {
        selectors: {
            "&:focus-within": {
                borderColor: vars.color.cobalt,
                color: vars.color.firn,
            },
        },
        ...tall,
    }),
);

export const uploadInput = style({
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    opacity: 0,
    cursor: "pointer",
});

export const status = style({
    ...ANNO,
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr)",
    alignItems: "start",
    gap: "8px",
    margin: "10px 0 0",
    minHeight: "15px",
});

export const statusTone = styleVariants({
    info: { color: vars.color.snowmelt },
    error: { color: vars.color.wine },
});

export const statusMark = style({
    width: "10px",
    height: "1px",
    marginTop: "7px",
    background: "currentColor",
});

/* One panel, seam-divided rows */

export const section = style({
    margin: "24px 0 0",
});

export const list = style({
    ...PANEL,
    listStyle: "none",
    margin: "8px 0 0",
    padding: 0,
    overflow: "hidden",
});

export const row = style(
    blend(ROW, {
        display: "grid",
        gridTemplateColumns: "8px 28px 1fr auto auto auto",
        gap: "12px",
        minHeight: "52px",
        padding: "8px 12px",
        "@media": {
            "(max-width: 720px)": { minHeight: "56px", gap: "10px" },
        },
    }),
);

const nodeBase = style(statusDot(vars.color.talus));

export const node = styleVariants({
    on: [nodeBase, { backgroundColor: vars.color.cobalt }],
    off: [nodeBase, { backgroundColor: vars.color.talus }],
});

export const iconPlate = style({
    width: "28px",
    height: "28px",
    display: "grid",
    placeItems: "center",
    overflow: "hidden",
    borderRadius: RADIUS.control,
    backgroundColor: SURFACE.inset,
    border: SEAM,
    color: vars.color.ash,
});

export const iconImg = style({
    width: "18px",
    height: "18px",
    objectFit: "contain",
});

export const info = style({
    minWidth: 0,
    display: "grid",
    gap: "2px",
});

export const name = style({
    fontSize: "13px",
    fontWeight: 560,
    color: vars.color.firn,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

export const meta = style({
    ...DATA,
    color: vars.color.ash,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

/** Format stamp: a 2px-radius data chip; CRX cobalt, XPI sandstone. */
const stampBase = style({
    ...DATA,
    padding: "1px 6px",
    fontSize: "11px",
    borderRadius: RADIUS.chip,
    border: "1px solid currentColor",
});

export const stamp = styleVariants({
    crx: [stampBase, { color: vars.color.cobalt }],
    xpi: [stampBase, { color: vars.color.sandstone }],
});

export { toggle, toggleInput, toggleThumb, toggleTrack } from "./schematic.css";

/* Remove: icon key at rest, armed wine key on the second press */

export const removeBtn = style(
    blend(KEY_ICON, {
        position: "relative",
        width: "28px",
        height: "28px",
        marginLeft: "8px",
        selectors: {
            "&::after": hitArea(),
            "&:hover, &:focus-visible": {
                color: vars.color.wine,
                backgroundColor: alpha(vars.color.wine, 10),
            },
            "&:focus-visible": focusRing,
        },
        "@media": {
            "(max-width: 720px)": { width: "44px", height: "44px" },
        },
    }),
);

export const removeArmed = style(
    blend(KEY_DANGER, KEY_DANGER_ARMED, {
        marginLeft: "8px",
        selectors: { "&:focus-visible": focusRing },
        ...tall,
    }),
);

export { emptyState as empty } from "./schematic.css";
