import { style, styleVariants } from "@vanilla-extract/css";

import { alpha, blend, DATA, FIELD, PANEL, SEAM, FLOW } from "./material.css";
import { ANNO } from "./schematic.css";
import { vars } from "./theme.css";

/* Status */

export const statusBlock = style({
    margin: "20px 0 0",
});

/** One wine-edged panel: title, then a seam-divided detail list. */
export const banned = style(
    blend(PANEL, {
        display: "grid",
        gridTemplateColumns: "auto 1fr",
        alignItems: "start",
        gap: "14px",
        padding: "16px",
        borderColor: alpha(vars.color.wine, 45),
    }),
);

export const bannedIcon = style({
    color: vars.color.wine,
});

export const bannedInfo = style({
    display: "grid",
    minWidth: 0,
});

export const bannedTitle = style({
    paddingBottom: "8px",
    fontSize: "14.5px",
    fontWeight: 600,
    color: vars.color.firn,
});

// Detail rows: label text snowmelt, values (dates, reasons) in mono.
export const bannedDetail = style({
    ...ANNO,
    ...DATA,
    padding: "8px 0",
    borderTop: SEAM,
    color: vars.color.snowmelt,
});

/* Controls */

// Label, count field, then the stats pushed to the far end.
export const controls = style({
    ...FLOW,
    gridTemplateColumns: "auto auto minmax(0, 1fr)",
    gap: "12px",
    margin: "24px 0 0",
    paddingBottom: "8px",
});

export const controlLabel = style({
    ...ANNO,
    whiteSpace: "nowrap",
});

export const controlInput = style(
    blend(FIELD, { ...DATA, width: "10ch", padding: "0 10px" }),
);

export const stats = style({
    ...ANNO,
    ...DATA,
    justifySelf: "end",
    textAlign: "right",
    color: vars.color.snowmelt,
});

/* Roll */

export const roll = style(
    blend(PANEL, {
        columnWidth: "220px",
        columnGap: "28px",
        margin: "14px 0 0",
        padding: "16px 18px",
    }),
);

export const domain = style({
    ...DATA,
    fontSize: "12px",
    lineHeight: 1.9,
    color: vars.color.snowmelt,
    breakInside: "avoid",
    overflowWrap: "anywhere",
});

export const sentinel = style({
    height: "1px",
});

const NOTE_BASE = {
    ...ANNO,
    margin: "22px 0 0",
    color: vars.color.snowmelt,
} as const;

export const note = styleVariants({
    loading: {
        ...NOTE_BASE,
        ...FLOW,
        gap: "9px",
    },
    end: {
        ...NOTE_BASE,
        ...DATA,
        display: "block",
        paddingTop: "10px",
        borderTop: SEAM,
    },
    error: {
        ...NOTE_BASE,
        display: "block",
        paddingTop: "10px",
        borderTop: SEAM,
        color: vars.color.wine,
    },
});
