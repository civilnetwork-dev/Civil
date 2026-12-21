import { globalStyle, style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DUR,
    EASE,
    FLOW,
    KEY_SECONDARY,
    RADIUS,
    SEAM,
    SURFACE,
} from "./material.css";
import { vars } from "./theme.css";

const PHONE = "screen and (max-width: 720px)";
const ROW_H = 36;
const ROW_GAP = 2;
const RAIL_PAD = 10;

/**
 * The frame every Civil page sits in: a panel rail of destinations beside
 * the page, split from it by one seam. That seam carries the seam light.
 */
export const shell = style({
    display: "grid",
    gridTemplateColumns: "220px minmax(0, 1fr)",
    minHeight: "100svh",
    backgroundColor: SURFACE.ground,
    "@media": {
        [PHONE]: {
            gridTemplateColumns: "minmax(0, 1fr)",
            // Short pages stretched the top bar to half the screen.
            gridTemplateRows: "auto 1fr",
        },
    },
});

export const sidebar = style({
    position: "sticky",
    top: 0,
    zIndex: 2,
    // Brand, destinations, then the foot pinned to the bottom of the rail.
    display: "grid",
    gridTemplateRows: "auto minmax(0, 1fr) auto",
    height: "100svh",
    padding: `14px ${RAIL_PAD}px`,
    backgroundColor: SURFACE.panel,
    borderRight: SEAM,
    "@media": {
        [PHONE]: {
            height: "auto",
            gridTemplateColumns: "minmax(0, 1fr) auto",
            gridTemplateRows: "none",
            alignItems: "center",
            gap: "10px",
            padding: "10px 16px",
            borderRight: "none",
            borderBottom: SEAM,
        },
    },
});

export const brand = style({
    display: "grid",
    alignItems: "center",
    justifyContent: "start",
    padding: "4px 8px 18px",
    borderRadius: RADIUS.control,
    "@media": {
        [PHONE]: { padding: "4px 0" },
    },
});

export const pagesButton = style(
    blend(KEY_SECONDARY, {
        display: "none",
        "@media": { [PHONE]: { display: "inline-grid", minHeight: "36px" } },
    }),
);

export const places = style({
    position: "relative",
    display: "grid",
    alignContent: "start",
    gap: `${ROW_GAP}px`,
    "@media": {
        [PHONE]: {
            gridColumn: "1 / -1",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            paddingTop: "6px",
        },
    },
});

export const row = style({
    ...FLOW,
    position: "relative",
    gap: "10px",
    height: `${ROW_H}px`,
    padding: "0 10px",
    borderRadius: RADIUS.control,
    color: vars.color.snowmelt,
    fontSize: "13px",
    fontWeight: 520,
    textDecoration: "none",
    transition: `background-color ${DUR.instant} ${EASE.out}, color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:hover": {
            backgroundColor: SURFACE.raised,
            color: vars.color.firn,
        },
        '&[aria-current="page"]': {
            backgroundColor: alpha(vars.color.cobalt, 9),
            color: vars.color.firn,
        },
    },
    "@media": { [PHONE]: { height: "44px" } },
});

export const rowIcon = style({
    color: vars.color.ash,
    transition: `color ${DUR.instant} ${EASE.out}`,
    selectors: {
        [`${row}:hover &`]: { color: vars.color.snowmelt },
        [`${row}[aria-current="page"] &`]: { color: vars.color.cobalt },
    },
});

/**
 * Seam light: a cobalt segment riding the seam between rail and page, level
 * with the current row. It travels on one axis only, slow off the mark and
 * docking hard, from the row the last page left (AppShell's useDoor).
 */
export const door = style({
    position: "absolute",
    top: `${(ROW_H - 20) / 2}px`,
    right: `-${RAIL_PAD + 1}px`,
    width: "2px",
    height: "20px",
    backgroundColor: vars.color.cobalt,
    transform: `translateY(calc(var(--door) * ${ROW_H + ROW_GAP}px))`,
    transition: `transform ${DUR.travel} ${EASE.travel}`,
    pointerEvents: "none",
    selectors: {
        "&[data-hidden]": { display: "none" },
    },
    "@media": { [PHONE]: { display: "none" } },
});

export const foot = style({
    paddingTop: "10px",
    borderTop: SEAM,
    "@media": {
        [PHONE]: {
            gridColumn: "1 / -1",
            paddingTop: "6px",
        },
    },
});

export const main = style({ minWidth: 0 });

// On a phone the rail folds into a top bar; the Pages key discloses it.
globalStyle(`${pagesButton}:not([aria-expanded="true"]) ~ div`, {
    "@media": { [PHONE]: { display: "none" } },
});
