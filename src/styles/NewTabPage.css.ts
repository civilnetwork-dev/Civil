import { globalStyle, keyframes, style } from "@vanilla-extract/css";

import {
    alpha,
    ARRIVE,
    blend,
    DATA,
    DUR,
    EASE,
    KEY_SECONDARY,
    PANEL,
    PANEL_HEAD,
    SEAM,
    SURFACE,
} from "./material.css";
import { vars } from "./theme.css";

const WIDE = "screen and (min-width: 1180px)";
const PHONE = "screen and (max-width: 720px)";

/**
 * New Tab: a centred working column (heading, search, bookmarks) and, on a
 * wide screen, the Connection panel beside it. The Kluane ridge runs along
 * the foot as one line.
 */
export const page = style({
    position: "relative",
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "1fr auto",
    alignItems: "start",
    gap: "24px",
    minHeight: "100svh",
    padding: "clamp(48px, 14vh, 140px) clamp(20px, 4vw, 48px) 0",
    overflow: "hidden",
    "@media": {
        [WIDE]: {
            gridTemplateColumns: "minmax(0, 1fr) 280px",
            columnGap: "40px",
        },
        [PHONE]: { paddingTop: "36px" },
    },
});

export const content = style({
    display: "grid",
    gap: "28px",
    width: "100%",
    maxWidth: "640px",
    justifySelf: "center",
    "@media": {
        [WIDE]: { justifySelf: "end", marginRight: "max(0px, 6vw - 40px)" },
    },
});

globalStyle(`${content} > *`, { animation: ARRIVE });
globalStyle(`${content} > :nth-child(2)`, { animationDelay: "50ms" });
globalStyle(`${content} > :nth-child(3)`, { animationDelay: "100ms" });

export const heading = style({
    margin: 0,
    fontSize: "clamp(32px, 4.2vw, 48px)",
    fontWeight: 600,
    lineHeight: 1.05,
    letterSpacing: "-0.03em",
    textWrap: "balance",
    color: vars.color.firn,
});

export const searchSeat = style({ width: "100%" });

export const openBrowser = style(
    blend(KEY_SECONDARY, {
        justifySelf: "start",
        minHeight: "40px",
        textDecoration: "none",
    }),
);

/* Bookmarks panel */

export const panel = style(blend(PANEL, { overflow: "hidden" }));

export const panelHead = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "baseline",
    gap: "12px",
    padding: "12px 14px",
    borderBottom: SEAM,
});

export const panelTitle = style({ ...PANEL_HEAD, margin: 0 });

export const panelLink = style({
    fontSize: "12.5px",
    color: vars.color.snowmelt,
    textDecoration: "none",
    borderRadius: "2px",
    transition: `color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:hover": { color: vars.color.firn, textDecoration: "underline" },
    },
});

export const list = style({ listStyle: "none", margin: 0, padding: 0 });

export const item = style({
    display: "grid",
    gridTemplateColumns: "16px minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "12px",
    minHeight: "40px",
    padding: "0 14px",
    borderBottom: SEAM,
    color: vars.color.firn,
    fontSize: "13px",
    textDecoration: "none",
    transition: `background-color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "li:last-child > &": { borderBottomColor: "transparent" },
        "&:hover": { backgroundColor: SURFACE.raised },
        "&:focus-visible": { outlineOffset: "-2px" },
    },
    "@media": { [PHONE]: { minHeight: "48px" } },
});

export const itemIcon = style({
    width: "16px",
    height: "16px",
    borderRadius: "2px",
    color: vars.color.ash,
});

export const itemTitle = style({
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
});

export const itemHost = style({
    ...DATA,
    color: vars.color.ash,
    "@media": { [PHONE]: { display: "none" } },
});

export const empty = style({
    margin: 0,
    padding: "16px 14px",
    fontSize: "13px",
    color: vars.color.ash,
});

/* Connection panel */

export const status = style(
    blend(PANEL, {
        display: "none",
        gap: "14px",
        padding: "14px",
        animation: ARRIVE,
        animationDelay: "150ms",
        "@media": {
            [WIDE]: { display: "grid", alignSelf: "start", marginTop: "10px" },
        },
    }),
);

export const facts = style({ display: "grid", margin: 0 });

export const fact = style({
    display: "grid",
    gridTemplateColumns: "64px minmax(0, 1fr)",
    gap: "10px",
    padding: "8px 0",
    borderTop: SEAM,
    fontSize: "12.5px",
});

globalStyle(`${fact} > dt`, { color: vars.color.ash });
globalStyle(`${fact} > dd`, {
    ...DATA,
    margin: 0,
    color: vars.color.firn,
    overflowWrap: "anywhere",
});
globalStyle(`${fact} > dd[data-found]`, { color: vars.color.calcite });

export const statusLink = style(
    blend(KEY_SECONDARY, {
        justifySelf: "start",
        minHeight: "30px",
        fontSize: "12.5px",
        textDecoration: "none",
    }),
);

/* Ridge */

const drawRidge = keyframes({
    from: { strokeDashoffset: 1 },
});

const rise = keyframes({
    from: { opacity: 0, transform: "translate3d(0, 6px, 0)" },
});

export const ridge = style({
    gridColumn: "1 / -1",
    alignSelf: "end",
    display: "block",
    width: "calc(100% + 2 * clamp(20px, 4vw, 48px))",
    height: "clamp(64px, 12vh, 120px)",
    margin: "0 calc(-1 * clamp(20px, 4vw, 48px))",
    overflow: "visible",
    pointerEvents: "none",
});

export const ridgeLine = style({
    fill: "none",
    stroke: alpha(vars.color.snowmelt, 34),
    strokeWidth: 1.25,
    strokeLinejoin: "round",
    vectorEffect: "non-scaling-stroke",
    strokeDasharray: 1,
    animation: `${drawRidge} ${DUR.draw} ${EASE.out} 200ms backwards`,
});

export const moon = style({
    fill: vars.color.calcite,
    animation: `${rise} 600ms ${EASE.out} 900ms backwards`,
});

export const footer = style({
    gridColumn: "1 / -1",
    margin: "0 calc(-1 * clamp(20px, 4vw, 48px))",
    padding: "10px clamp(20px, 4vw, 48px) 14px",
    borderTop: SEAM,
    backgroundColor: SURFACE.panel,
    fontSize: "12px",
    color: vars.color.ash,
});
