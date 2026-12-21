import { style } from "@vanilla-extract/css";

import {
    blend,
    DUR,
    EASE,
    FIELD,
    KEY_PRIMARY,
    MENU,
    MENU_ITEM,
} from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

export const sbRoot = style({
    position: "relative",
    fontFamily: FONT_SANS,
    width: "100%",
});

/** New Tab search: a 44px FIELD seating the primary Browse key. */
export const sbInputWrapper = style(
    blend(FIELD, {
        // Search glyph, the input, then Browse; tiny screens drop the glyph.
        display: "grid",
        gridTemplateColumns: "auto minmax(0, 1fr) auto",
        alignItems: "center",
        gap: "12px",
        minHeight: "44px",
        padding: "0 4px 0 14px",
        "@media": {
            "(max-width: 600px)": { gap: "10px", paddingLeft: "12px" },
            "(max-width: 355px)": {
                gridTemplateColumns: "minmax(0, 1fr) auto",
            },
        },
    }),
);

export const sbSearchIcon = style({
    color: vars.color.ash,
    transition: `color ${DUR.quick} ${EASE.out}`,
    "@media": { "(max-width: 355px)": { display: "none" } },
    selectors: {
        [`${sbInputWrapper}:focus-within &`]: { color: vars.color.cobalt },
    },
});

export const sbInput = style({
    minWidth: 0,
    width: "100%",
    border: "none",
    background: "transparent",
    color: vars.color.firn,
    fontFamily: FONT_SANS,
    fontSize: "15px",
    outline: "none",
    caretColor: vars.color.cobalt,
    selectors: {
        "&::placeholder": {
            color: vars.color.ash,
            "@media": { "(max-width: 375px)": { fontSize: "14px" } },
        },
        "&:focus-visible": { outline: "none" },
    },
});

export const sbButton = style(
    blend(KEY_PRIMARY, {
        minHeight: "36px",
        minWidth: "40px",
        padding: "0 14px",
        "@media": { "(max-width: 600px)": { padding: "0 10px" } },
        selectors: {
            "&:focus-visible": {
                outline: `2px solid ${vars.color.firn}`,
                outlineOffset: "1px",
            },
        },
    }),
);

export const sbNotice = style({
    margin: "10px 4px 0",
    color: vars.color.snowmelt,
    fontSize: "13px",
    lineHeight: 1.5,
});

export const sbButtonLabel = style({
    "@media": { "(max-width: 600px)": { display: "none" } },
});

export const sbDropdown = style(
    blend(MENU, {
        position: "absolute",
        top: "calc(100% + 6px)",
        left: 0,
        width: "100%",
        maxHeight: "280px",
        overflowY: "auto",
        zIndex: 10000,
        listStyle: "none",
        boxSizing: "border-box",
    }),
);

export const sbRow = style(
    blend(MENU_ITEM, {
        display: "block",
        minHeight: "34px",
        padding: "7px 10px",
        lineHeight: 1.4,
    }),
);
