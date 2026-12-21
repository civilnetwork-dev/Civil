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
    RADIUS,
    ROW,
    LEAD_FILL,
} from "./material.css";
import { vars } from "./theme.css";

const TOUCH = "screen and (max-width: 720px)";

/* Lookup */

export const lookup = style(
    blend(FIELD, LEAD_FILL, {
        gap: "12px",
        margin: "20px 0 12px",
        minHeight: "36px",
    }),
);

export const lookupCount = style({
    ...DATA,
    color: vars.color.snowmelt,
    whiteSpace: "nowrap",
});

/* Register */

export const register = style(
    blend(PANEL, {
        listStyle: "none",
        margin: "8px 0 0",
        padding: 0,
        display: "grid",
        overflow: "hidden",
        selectors: { "&:empty": { display: "none" } },
    }),
);

export const row = style(
    blend(ROW, {
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) 32px",
        gap: "8px",
        padding: "0 6px 0 0",
        minHeight: "44px",
    }),
);

export const openBtn = style({
    display: "grid",
    gridTemplateColumns: "16px minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "12px",
    width: "100%",
    minWidth: 0,
    padding: "8px 12px",
    background: "none",
    border: "none",
    borderRadius: RADIUS.control,
    textAlign: "left",
    cursor: "pointer",
    outline: "none",
    selectors: {
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "-2px",
        },
    },
});

export const stamp = style({
    width: "16px",
    height: "16px",
    display: "grid",
    placeItems: "center",
    overflow: "hidden",
});

export const stampImg = style({
    width: "16px",
    height: "16px",
    objectFit: "contain",
});

export const stampFallback = style([stamp, { color: vars.color.ash }]);

// The title keeps its width while it fits; the address takes what is left.
export const entry = style({
    minWidth: 0,
    display: "grid",
    gridTemplateColumns: "minmax(0, max-content) minmax(0, 1fr)",
    alignItems: "baseline",
    gap: "12px",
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

export const entryUrl = style({
    ...DATA,
    minWidth: 0,
    color: vars.color.ash,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    "@media": { [TOUCH]: { display: "none" } },
});

export const entryAdded = style({
    ...DATA,
    color: vars.color.ash,
    justifySelf: "end",
    whiteSpace: "nowrap",
    textAlign: "right",
});

/** Always in layout (opacity only), so revealing it never shifts the row. */
export const removeBtn = style(
    blend(KEY_ICON, {
        position: "relative",
        width: "28px",
        height: "28px",
        opacity: 0,
        transition: `opacity ${DUR.instant} ${EASE.out}, background-color ${DUR.instant} ${EASE.out}, color ${DUR.instant} ${EASE.out}`,
        selectors: {
            "&::after": hitArea(),
            [`${row}:hover &, ${row}:focus-within &, &:focus-visible`]: {
                opacity: 1,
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
            "(hover: none)": { opacity: 1 },
            [TOUCH]: { width: "36px", height: "36px" },
        },
    }),
);

/* Empty */

export { emptyAction, emptyState as empty } from "./schematic.css";
