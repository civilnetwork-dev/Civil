import { style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DATA,
    DUR,
    EASE,
    FIELD,
    hitArea,
    KEY_ICON,
    PANEL,
    PANEL_HEAD,
    RADIUS,
    ROW,
    SEAM,
    SURFACE,
    FLOW,
    LEAD_FILL,
} from "./material.css";
import { ANNO } from "./schematic.css";
import { vars } from "./theme.css";

const NARROW = "screen and (max-width: 560px)";
const TOUCH = "screen and (max-width: 720px)";

// The filter up to 420px wide, then the count; stacked on a narrow screen.
export const scopeRow = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 420px) auto",
    alignItems: "center",
    gap: "16px",
    "@media": { [NARROW]: { gridTemplateColumns: "minmax(0, 1fr)" } },
    margin: "20px 0 24px",
});

export const filterField = style(
    blend(FIELD, {
        ...LEAD_FILL,
        position: "relative",
        gap: "8px",
        minHeight: "36px",
    }),
);

export const filterHint = style({
    ...DATA,
    display: "grid",
    placeItems: "center",
    minWidth: "20px",
    height: "20px",
    padding: "0 4px",
    border: SEAM,
    borderRadius: RADIUS.chip,
    color: vars.color.ash,
    transition: `opacity ${DUR.instant} ${EASE.out}`,
    selectors: {
        [`${filterField}:focus-within &`]: { opacity: 0 },
    },
});

export const scopeStat = style({
    ...DATA,
    color: vars.color.snowmelt,
    whiteSpace: "nowrap",
});

export const list = style({
    display: "grid",
    gap: "24px",
});

export const dayGroup = style({
    display: "grid",
    gap: "8px",
});

export const dayRuleEl = style({ margin: 0, ...PANEL_HEAD });

// The meter up to 640px, the count at the far end; on a narrow screen the
// count comes first and the meter takes the line below.
export const dayMetrics = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 640px) auto",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    "@media": {
        [NARROW]: {
            gridTemplateColumns: "minmax(0, 1fr)",
            justifyContent: "stretch",
        },
    },
});

/** 24 hourly bars on one baseline seam: plain fills, no ticks. */
export const dayMeter = style({
    position: "relative",
    display: "grid",
    gridAutoFlow: "column",
    gridAutoColumns: "minmax(2px, 1fr)",
    alignItems: "end",
    gap: "2px",
    height: "20px",
    paddingBottom: "3px",
    cursor: "default",
    "@media": { [NARROW]: { order: 1 } },
    selectors: {
        "&::after": {
            content: '""',
            position: "absolute",
            left: 0,
            right: 0,
            bottom: "2px",
            height: "1px",
            background: SURFACE.seam,
        },
    },
});

export const dayMeterBar = style({
    position: "relative",
    height: "100%",
    selectors: {
        "&::after": {
            content: '""',
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: "max(2px, var(--fill, 0%))",
            background: SURFACE.seamStrong,
            borderRadius: "1px 1px 0 0",
            transition: `background-color ${DUR.instant} ${EASE.out}`,
        },
        "&:hover::after": { background: vars.color.snowmelt },
    },
});

export const dayMeterBarOn = style({
    selectors: {
        "&::after": { background: vars.color.cobalt },
        "&:hover::after": { background: vars.color.firn },
    },
});

// Hour ticks are retired in Icefield Console; the class stays so markup holds.
export const dayMeterBarTick = style({});

export const dayCount = style({
    ...DATA,
    ...FLOW,
    alignItems: "baseline",
    gap: "4px",
    color: vars.color.firn,
});

export const dayCountUnit = style({ color: vars.color.snowmelt });

export const entries = style(
    blend(PANEL, {
        display: "grid",
        overflow: "hidden",
    }),
);

export const entry = style(
    blend(ROW, {
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) 32px",
        gap: "8px",
        padding: "0 6px 0 12px",
        minHeight: "40px",
        "@media": { [TOUCH]: { minHeight: "44px" } },
    }),
);

export const entrySummary = style({
    display: "grid",
    gridTemplateColumns: "16px minmax(0, 1fr) auto auto",
    alignItems: "center",
    gap: "12px",
    padding: "8px 0",
    width: "100%",
    minWidth: 0,
    background: "none",
    border: "none",
    borderRadius: RADIUS.control,
    cursor: "pointer",
    color: "inherit",
    font: "inherit",
    textAlign: "inherit",
    selectors: {
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "2px",
        },
    },
});

export const entryHost = style({
    ...DATA,
    color: vars.color.ash,
    justifySelf: "end",
    maxWidth: "22ch",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    "@media": { [NARROW]: { display: "none" } },
});

export const entryStamp = style({
    ...DATA,
    color: vars.color.ash,
    justifySelf: "end",
    minWidth: "7ch",
    textAlign: "right",
});

export const favicon = style({
    width: "16px",
    height: "16px",
    objectFit: "contain",
    color: vars.color.ash,
});

export const entryTitle = style({
    minWidth: 0,
    fontSize: "13px",
    fontWeight: 500,
    color: vars.color.firn,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

/** Always in layout (opacity only), so revealing it never shifts the row. */
export const deleteBtn = style(
    blend(KEY_ICON, {
        position: "relative",
        width: "28px",
        height: "28px",
        opacity: 0,
        pointerEvents: "none",
        transition: `opacity ${DUR.instant} ${EASE.out}, background-color ${DUR.instant} ${EASE.out}, color ${DUR.instant} ${EASE.out}`,
        selectors: {
            "&::after": hitArea(),
            [`${entry}:hover &, ${entry}:focus-within &`]: {
                opacity: 1,
                pointerEvents: "auto",
            },
            "&:hover:not(:disabled), &:focus-visible": {
                color: vars.color.wine,
                backgroundColor: alpha(vars.color.wine, 12),
            },
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "2px",
            },
        },
        "@media": {
            "(hover: none)": { opacity: 1, pointerEvents: "auto" },
            [TOUCH]: { width: "36px", height: "36px" },
        },
    }),
);

export { emptyAction, emptyState as empty } from "./schematic.css";

export const emptyText = style({
    ...ANNO,
    color: vars.color.snowmelt,
});
