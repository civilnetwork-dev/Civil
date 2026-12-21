import { globalStyle, style } from "@vanilla-extract/css";

import {
    blend,
    DATA,
    DUR,
    EASE,
    hitArea,
    KEY_ICON,
    KEY_QUIET,
    SEAM,
    SURFACE,
    FLOW,
} from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

/**
 * Bookmarks strip: a 30px panel band under a seam. Collapses automatically
 * when empty with no action.
 */

export const bar = style({
    ...FLOW,
    // Bookmarks keep their width and the strip scrolls, never squeezes them.
    gridAutoColumns: "max-content",
    gap: "2px",
    height: "30px",
    padding: "0 8px",
    backgroundColor: SURFACE.panel,
    borderBottom: SEAM,
    overflowX: "auto",
    overflowY: "hidden",
    selectors: {
        "&::-webkit-scrollbar": { display: "none" },
    },
});

export const bookmark = style(
    blend(KEY_QUIET, {
        gap: "6px",
        height: "26px",
        minHeight: 0,
        padding: "0 8px",
        fontSize: "12.5px",
        fontFamily: FONT_SANS,
        fontWeight: 450,
        maxWidth: "176px",
        selectors: {
            "&::after": hitArea(),
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "-1px",
            },
        },
    }),
);

export const bookmarkFavicon = style({
    width: "14px",
    height: "14px",
    objectFit: "contain",
});

export const bookmarkFaviconFallback = style({
    width: "14px",
    height: "14px",
    display: "grid",
    placeItems: "center",
    color: vars.color.ash,
});

export const bookmarkLabel = style({
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    minWidth: 0,
});

export const bookmarkRemove = style({
    position: "relative",
    zIndex: 1,
    display: "grid",
    placeItems: "center",
    width: "14px",
    height: "14px",
    background: "transparent",
    border: "none",
    color: vars.color.ash,
    cursor: "pointer",
    padding: 0,
    opacity: 0,
    pointerEvents: "none",
    transition: `color ${DUR.instant} ${EASE.out}, opacity ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:hover": { color: vars.color.wine },
        "&:focus-visible": {
            opacity: 1,
            pointerEvents: "auto",
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "1px",
        },
    },
});

globalStyle(
    `.${bookmark}:hover .${bookmarkRemove}, .${bookmark}:focus-within .${bookmarkRemove}`,
    { opacity: 1, pointerEvents: "auto" },
);

globalStyle(`.${bookmarkRemove}`, {
    "@media": {
        "(hover: none)": { opacity: 1, pointerEvents: "auto" },
    },
});

export const separator = style({
    width: "1px",
    height: "14px",
    backgroundColor: SURFACE.seamStrong,
    margin: "0 4px",
});

export const addBookmarkBtn = style(
    blend(KEY_ICON, {
        width: "26px",
        height: "26px",
        selectors: {
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "-1px",
            },
        },
    }),
);

export const emptyHint = style({
    ...DATA,
    fontFamily: FONT_SANS,
    fontVariationSettings: "normal",
    fontSize: "12px",
    color: vars.color.ash,
    paddingLeft: "6px",
    userSelect: "none",
});

// Keep the strip whenever it offers an action, including Add bookmark.
globalStyle(`${bar}:has(${emptyHint}:only-child)`, { display: "none" });
