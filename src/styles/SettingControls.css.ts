import { globalStyle, style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DUR,
    EASE,
    FIELD,
    KEY_SECONDARY,
    MENU,
    MENU_ITEM,
    RADIUS,
    SEAM,
    SURFACE,
} from "./material.css";
import { ANNO, FONT_MONO, FONT_SANS, toggle } from "./schematic.css";
import { vars } from "./theme.css";

/**
 * Shared setting rows for Settings and Setup: label and description left,
 * control right, rows split by seams. Selects are `FIELD` wells whose picker
 * is a `MENU`; browsers without `base-select` keep the native list.
 */
export const row = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "12px 28px",
    padding: "14px 0",
    selectors: { "* + &": { borderTop: SEAM } },
    "@media": {
        "(max-width: 600px)": {
            gridTemplateColumns: "minmax(0, 1fr)",
            alignItems: "stretch",
            selectors: {
                [`&:has(${toggle})`]: {
                    gridTemplateColumns: "minmax(0, 1fr) auto",
                    alignItems: "center",
                    gap: "18px",
                },
            },
        },
    },
});

export const rowText = style({ minWidth: 0 });

export const rowLabel = style({
    display: "block",
    fontSize: "13px",
    fontWeight: 560,
    lineHeight: 1.4,
    color: vars.color.firn,
});

export const rowHint = style({
    ...ANNO,
    display: "block",
    maxWidth: "62ch",
    fontSize: "12.5px",
    marginTop: "2px",
    lineHeight: 1.5,
});

export const traits = style({
    display: "grid",
    gridTemplateColumns: "max-content minmax(0, 1fr)",
    gap: "2px 12px",
    marginTop: "6px",
});

export const trait = style({ display: "contents" });

export const traitName = style({ fontWeight: 560, color: vars.color.firn });

export const rowControl = style({
    display: "grid",
    gridAutoFlow: "column",
    alignItems: "center",
    justifyContent: "end",
    gap: "8px",
    "@media": {
        "(max-width: 600px)": {
            gridAutoFlow: "row",
            justifyContent: "stretch",
        },
    },
});

export const rowError = style({
    ...ANNO,
    display: "block",
    marginTop: "6px",
    color: vars.color.wine,
});

export const rowOff = style({ opacity: 0.52 });

// Transparent hit area reaching past the 34x18 switch to 40x40px.
export const switchHit = style({
    selectors: {
        [`${toggle} &`]: {
            top: "-11px",
            left: "-3px",
            width: "calc(100% + 6px)",
            height: "calc(100% + 22px)",
        },
    },
});

export const well = style(
    blend(FIELD, {
        position: "relative",
        display: "inline-grid",
        alignItems: "center",
        minWidth: 0,
        padding: 0,
        "@media": {
            "(max-width: 600px)": { width: "100%" },
            "(min-width: 601px)": { minWidth: "220px" },
        },
    }),
);

const CONTROL = {
    width: "100%",
    minWidth: 0,
    minHeight: "32px",
    padding: "0 12px",
    background: "none",
    border: "none",
    outline: "none",
    appearance: "none",
    fontFamily: FONT_SANS,
    fontSize: "13px",
    color: vars.color.firn,
    caretColor: vars.color.cobalt,
    "::placeholder": { color: vars.color.ash, opacity: 1 },
    selectors: {
        "&:focus-visible": { outline: "none" },
        "&:disabled": { cursor: "not-allowed" },
    },
} as const;

export const control = style(CONTROL);

// csstype doesn't list base-select yet.
const BASE_SELECT = "base-select" as unknown as "auto";
const CUSTOM_SELECT = "(appearance: base-select)";

export const selectControl = style({
    ...CONTROL,
    // A base-select select is a flex box with `align-items: normal`, which
    // pinned the chosen option's text to the top of the field.
    display: "grid",
    alignItems: "center",
    appearance: ["none", BASE_SELECT],
    paddingRight: "34px",
    cursor: "pointer",
});

globalStyle(`${selectControl}::picker(select)`, {
    ...MENU,
    appearance: BASE_SELECT,
    marginBlock: "4px",
    color: vars.color.firn,
});

// `globalStyle` takes no `selectors`; the hover state is its own rule below.
const { selectors: _itemStates, ...OPTION } = MENU_ITEM;

globalStyle(`${selectControl} option`, {
    ...OPTION,
    cursor: "pointer",
    "@supports": { [CUSTOM_SELECT]: { minHeight: "30px" } },
});

globalStyle(
    `${selectControl} option:hover, ${selectControl} option:focus-visible`,
    {
        backgroundColor: SURFACE.seam,
        color: vars.color.firn,
    },
);

globalStyle(`${selectControl} option::checkmark`, { color: vars.color.cobalt });

globalStyle(`${selectControl}::picker-icon`, { display: "none" });

// The picker lives in the top layer, outside the global motion reset.
globalStyle(`${selectControl}::picker(select)`, {
    "@media": { "(prefers-reduced-motion: reduce)": { animation: "none" } },
});
globalStyle(`[data-motion="reduce"] ${selectControl}::picker(select)`, {
    animation: "none",
});

// The old open-state loop drawing is retired; the elements stay inert.
const INERT = { display: "none" } as const;
export const selectLoop = style(INERT);
export const selectLoopCobalt = style(INERT);
export const selectLoopCalcite = style(INERT);

export const selectMark = style({
    position: "absolute",
    right: "10px",
    color: vars.color.ash,
    pointerEvents: "none",
    transition: `color ${DUR.quick} ${EASE.out}, transform ${DUR.quick} ${EASE.out}`,
    selectors: {
        [`${well}:focus-within &`]: { color: vars.color.cobalt },
        [`${well}:has(${selectControl}:open) &`]: {
            color: vars.color.cobalt,
            transform: "rotate(180deg)",
        },
    },
});

export const key = style(
    blend(KEY_SECONDARY, { fontFamily: FONT_SANS, minHeight: "32px" }),
);

export const hostForm = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridAutoColumns: "auto",
    gridAutoFlow: "column",
    alignItems: "center",
    gap: "8px",
    marginTop: "12px",
});

export const area = style(
    blend(FIELD, {
        display: "block",
        width: "100%",
        minHeight: "120px",
        padding: "10px 12px",
        fontFamily: FONT_MONO,
        fontVariationSettings: '"MONO" 1, "CASL" 0',
        fontSize: "12.5px",
        lineHeight: 1.5,
        outline: "none",
        resize: "vertical",
    }),
);

export const notice = style({
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
    alignItems: "start",
    gap: "12px",
    padding: "12px 14px",
    margin: "0 0 20px",
    backgroundColor: alpha(vars.color.calcite, 8),
    border: `1px solid ${alpha(vars.color.calcite, 45)}`,
    borderRadius: RADIUS.panel,
});

export const noticeMark = style({
    marginTop: "2px",
    color: vars.color.calcite,
});

export const noticeText = style({
    margin: 0,
    fontSize: "13px",
    lineHeight: 1.5,
    color: vars.color.firn,
});

export const noticeDismiss = style(
    blend(KEY_SECONDARY, { ...ANNO, minHeight: "28px", padding: "0 10px" }),
);
