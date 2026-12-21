import { globalStyle, style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DATA,
    MENU,
    MENU_ITEM,
    SURFACE,
    LEAD_FILL,
} from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

/** Context menu: a raised MENU panel of rows split by seam lines. */

export const iframeCover = style({
    position: "fixed",
    inset: 0,
    zIndex: 9998,
    background: "transparent",
    pointerEvents: "all",
});

const sheet = blend(MENU, {
    fontFamily: FONT_SANS,
    fontSize: "13px",
    color: vars.color.firn,
    userSelect: "none",
});

export const menu = style(
    blend(sheet, {
        position: "fixed",
        zIndex: 9999,
        width: "224px",
        transformOrigin: "top left",
    }),
);

export const menuItem = style(
    blend(MENU_ITEM, LEAD_FILL, {
        boxSizing: "border-box",
        selectors: {
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "-2px",
            },
        },
    }),
);

export const menuItemDanger = style({
    color: vars.color.wine,
    selectors: {
        "&:hover, &:focus-within": {
            backgroundColor: alpha(vars.color.wine, 14),
            color: vars.color.wine,
        },
    },
});

export const menuItemIcon = style({
    display: "grid",
    placeItems: "center",
    width: "16px",
    height: "16px",
    color: vars.color.ash,
    selectors: {
        [`.${menuItem}:hover &`]: { color: vars.color.firn },
        [`.${menuItemDanger} &`]: { color: "inherit" },
    },
});

export const menuItemLabel = style({
    minWidth: 0,
    color: "inherit",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
});

export const menuItemShortcut = style({
    ...DATA,
    fontSize: "11.5px",
    color: vars.color.ash,
    paddingLeft: "16px",
});

export const separator = style({
    height: "1px",
    margin: "4px -4px",
    backgroundColor: SURFACE.seam,
    pointerEvents: "none",
});

export const subMenuArrow = style({
    fontSize: "12px",
    color: vars.color.ash,
    paddingLeft: "16px",
    lineHeight: 1,
});

export const subMenu = style(
    blend(sheet, {
        display: "none",
        position: "absolute",
        top: "-5px",
        left: "100%",
        marginLeft: "4px",
        width: "204px",
        zIndex: 10000,
    }),
);

export const subMenuWrap = style({
    position: "relative",
    width: "100%",
});

globalStyle(`.${subMenuWrap}:hover > .${subMenu}`, {
    display: "block",
});
