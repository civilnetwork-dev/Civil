import { globalStyle, keyframes, style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DATA,
    DUR,
    EASE,
    FIELD,
    FIELD_FOCUS,
    GROUND,
    hitArea,
    KEY_ICON,
    KEY_PRIMARY,
    MENU,
    MENU_ITEM,
    RADIUS,
    SEAM,
    SHADOW,
    SURFACE,
    FLOW,
    LEAD_FILL,
} from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

/**
 * Browser chrome (DESIGN.md, Layout): flat tabs on the ground, split by
 * seams. The active tab is raised to the toolbar's panel and the seam under
 * it opens, so tab and toolbar read as one surface. The seam under the
 * toolbar carries the loading light.
 */

const TAB_H = "34px";
const PHONE = "(max-width: 600px)";
const QUICK = `${DUR.instant} ${EASE.out}`;

// A new tab slides open from its left edge on the travel curve. `backwards`
// drops the clip once it lands so the open seam is never cut.
const tabInsert = keyframes({
    from: { opacity: 0, clipPath: "inset(0 100% 0 0)" },
    to: { opacity: 1, clipPath: "inset(0 0 0 0)" },
});

// The loading light: one cobalt segment running along the toolbar's seam.
const seamRun = keyframes({
    from: { backgroundPosition: "-40% 0" },
    to: { backgroundPosition: "140% 0" },
});

// Chrome on top, the page below it; tab search floats over both.
export const browser = style({
    display: "grid",
    gridTemplateRows: "auto minmax(0, 1fr)",
    width: "100%",
    height: "100dvh",
    minHeight: 0,
    background: SURFACE.ground,
    fontFamily: FONT_SANS,
    fontSize: "13px",
    color: vars.color.firn,
    overflow: "hidden",
});

export const browserChrome = style({
    backgroundColor: SURFACE.ground,
    position: "relative",
    zIndex: 3,
});

// Tab widths come from TabStrip's measurement; a track may still shrink to
// nothing rather than push the new-tab key out of the strip.
export const browserTabstrip = style({
    ...FLOW,
    gridAutoColumns: "minmax(0, auto)",
    alignItems: "end",
    gap: "1px",
    padding: "6px 8px 0",
    borderBottom: SEAM,
    position: "relative",
});

export const tab = style({
    ...LEAD_FILL,
    position: "relative",
    gap: "8px",
    padding: "0 6px 0 12px",
    height: TAB_H,
    minWidth: 0,
    userSelect: "none",
    backgroundColor: "transparent",
    border: "1px solid transparent",
    borderBottom: 0,
    borderRadius: `${RADIUS.panel} ${RADIUS.panel} 0 0`,
    color: vars.color.ash,
    cursor: "pointer",
    transition: `background-color ${QUICK}, color ${QUICK}`,
    animation: `${tabInsert} ${DUR.base} ${EASE.travel} backwards`,
    selectors: {
        // Seams between resting tabs; none beside the active one.
        "& + &::before": {
            content: '""',
            position: "absolute",
            left: "-1px",
            top: "9px",
            bottom: "9px",
            borderLeft: SEAM,
        },
        "&:hover": {
            backgroundColor: alpha(vars.color.stratum, 45),
            color: vars.color.snowmelt,
        },
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "-2px",
        },
    },
});

export const tabActive = style({
    backgroundColor: SURFACE.panel,
    borderColor: SURFACE.seam,
    color: vars.color.firn,
    zIndex: 1,
    // Cover the strip's seam so the tab opens into the toolbar below.
    marginBottom: "-1px",
    height: `calc(${TAB_H} + 1px)`,
    selectors: {
        "&:hover": {
            backgroundColor: SURFACE.panel,
            color: vars.color.firn,
        },
        "&::before, & + &::before": { display: "none" },
    },
});

globalStyle(`.${tabActive} + .${tab}::before`, { display: "none" });

export const tabIconActive = style({
    color: vars.color.cobalt,
});

export const tabTitleActive = style({
    fontWeight: 600,
});

export const tabCloseActive = style({
    opacity: 1,
    pointerEvents: "auto",
});

export const tabDragging = style({
    opacity: 0.35,
});

globalStyle(`.${tab}[data-tab-drop-over="true"]`, {
    backgroundColor: alpha(vars.color.cobalt, 12),
    borderColor: alpha(vars.color.cobalt, 60),
    color: vars.color.firn,
});

export const tabFavicon = style({
    width: "14px",
    height: "14px",
    objectFit: "contain",
});

export const tabIcon = style({
    display: "grid",
    placeItems: "center",
    width: "14px",
    height: "14px",
    color: vars.color.ash,
    transition: `color ${QUICK}`,
});

export const tabTitle = style({
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: "13px",
    fontWeight: 500,
});

export const tabClose = style({
    position: "relative",
    display: "grid",
    placeItems: "center",
    width: "22px",
    height: "22px",
    borderRadius: RADIUS.control,
    border: "none",
    background: "transparent",
    color: vars.color.ash,
    cursor: "pointer",
    padding: 0,
    opacity: 0,
    pointerEvents: "none",
    transition: `opacity ${QUICK}, background-color ${QUICK}, color ${QUICK}`,
    "@media": {
        "(hover: none)": { opacity: 1, pointerEvents: "auto" },
    },
    selectors: {
        "&::after": hitArea(),
        // The current tab can always be closed. (tabCloseActive alone lost:
        // it is declared before this rule, so this rule's hidden state won.)
        [`${tabActive} &`]: { opacity: 1, pointerEvents: "auto" },
        [`.${tab}:hover &, .${tab}:focus-within &, &:focus-visible`]: {
            opacity: 1,
            pointerEvents: "auto",
        },
        "&:hover": {
            color: vars.color.firn,
            backgroundColor: SURFACE.seamStrong,
        },
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "-2px",
        },
    },
});

export const tabNew = style(
    blend(KEY_ICON, {
        alignSelf: "center",
        width: "28px",
        height: "28px",
        marginLeft: "4px",
        selectors: {
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "1px",
            },
        },
    }),
);

export const tabDragClone = style({
    ...LEAD_FILL,
    gap: "8px",
    padding: "0 12px",
    overflow: "hidden",
    backgroundColor: SURFACE.raised,
    border: `1px solid ${SURFACE.seamStrong}`,
    borderRadius: RADIUS.panel,
    boxShadow: SHADOW.float,
    color: vars.color.firn,
    pointerEvents: "none",
    cursor: "grabbing",
    willChange: "transform",
    transition: "none",
    fontFamily: FONT_SANS,
    fontSize: "13px",
});

/* Toolbar */

// The address bar takes the row; extension and settings keys follow it.
export const urlbarRow = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridAutoFlow: "column",
    gridAutoColumns: "auto",
    alignItems: "center",
    gap: "4px",
    padding: "5px 8px",
    backgroundColor: SURFACE.panel,
    borderBottom: SEAM,
    position: "relative",
    zIndex: 2,
    "@media": { [PHONE]: { padding: "4px 6px" } },
    selectors: {
        // The loading light rides the seam itself (bottom: -1px). At rest
        // under reduced motion it holds still at the centre.
        "&[data-loading]::after": {
            content: '""',
            position: "absolute",
            left: 0,
            right: 0,
            bottom: "-1px",
            height: "1px",
            backgroundImage: `linear-gradient(90deg, transparent, ${vars.color.cobalt}, transparent)`,
            backgroundSize: "28% 100%",
            backgroundRepeat: "no-repeat",
            backgroundPosition: "50% 0",
            animation: `${seamRun} 1100ms ${EASE.travel} infinite`,
            pointerEvents: "none",
        },
    },
});

// Back, forward, reload and tab search, then the omnibox.
export const urlbar = style({
    display: "grid",
    gridTemplateColumns: "repeat(4, auto) minmax(0, 1fr)",
    alignItems: "center",
    gap: "2px",
    height: "36px",
    minWidth: 0,
});

const chromeBtn = blend(KEY_ICON, {
    "@media": { [PHONE]: { width: "30px", height: "36px" } },
    selectors: {
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "1px",
        },
    },
});

export const extensionsBtn = style(chromeBtn);

export const urlbarNavBtn = style(chromeBtn);

export const urlbarNavBtnDim = style({
    opacity: 0.35,
    cursor: "default",
});

globalStyle(`.${urlbarNavBtn}:disabled`, { opacity: 0.35, cursor: "default" });

export const urlbarOmniboxWrap = style({
    minWidth: 0,
    position: "relative",
    margin: "0 6px",
    "@media": {
        [PHONE]: {
            margin: "0 2px",
            selectors: {
                "&:focus-within": {
                    position: "absolute",
                    inset: "4px 4px auto",
                    zIndex: 3,
                },
            },
        },
    },
});

export const urlbarOmnibox = style(
    blend(FIELD, {
        boxSizing: "border-box",
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr) auto",
        alignItems: "center",
        gap: "8px",
        height: "32px",
        minHeight: 0,
        padding: "0 4px 0 10px",
        "@media": { [PHONE]: { padding: "0 4px 0 6px", gap: "4px" } },
    }),
);

export const urlbarOmniboxFocus = style(FIELD_FOCUS);

export const urlbarLock = style({
    display: "grid",
    placeItems: "center",
    color: vars.color.juniper,
});

// The lock shows on a loaded page; the input keeps the flexible track.
globalStyle(`${urlbarOmnibox}:has(> .${urlbarLock})`, {
    gridTemplateColumns: "auto minmax(0, 1fr) auto",
});

export const urlbarInput = style(
    blend(DATA, {
        minWidth: 0,
        border: "none",
        background: "transparent",
        color: vars.color.firn,
        fontSize: "13px",
        fontFamily: FONT_SANS,
        outline: "none",
        caretColor: vars.color.cobalt,
        padding: 0,
        selectors: {
            "&::selection": { background: alpha(vars.color.cobalt, 30) },
            // The prompt is a sentence, not an address.
            "&::placeholder": {
                color: vars.color.ash,
                opacity: 1,
                fontVariationSettings: '"MONO" 0, "CASL" 0',
            },
            "&:focus-visible": { outline: "none" },
        },
    }),
);

export const urlbarGoBtn = style({
    position: "relative",
    display: "grid",
    placeItems: "center",
    width: "26px",
    height: "24px",
    border: "none",
    borderRadius: RADIUS.control,
    background: "transparent",
    color: vars.color.ash,
    cursor: "pointer",
    padding: 0,
    transition: `background-color ${QUICK}, color ${QUICK}`,
    "@media": {
        "(max-width: 355px)": {
            selectors: {
                [`.${urlbarInput}:placeholder-shown:not(:focus) + &`]: {
                    display: "none",
                },
            },
        },
    },
    selectors: {
        "&::after": hitArea(),
        "&:hover": {
            color: vars.color.firn,
            backgroundColor: SURFACE.raised,
        },
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "1px",
        },
    },
});

export const urlbarSuggestions = style(
    blend(MENU, {
        position: "absolute",
        boxSizing: "border-box",
        top: "calc(100% + 4px)",
        left: 0,
        right: 0,
        listStyle: "none",
        margin: 0,
        zIndex: 100,
    }),
);

export const urlbarSuggestionRow = style(
    blend(MENU_ITEM, {
        display: "block",
        width: "auto",
        lineHeight: "32px",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
    }),
);

export const urlbarHistoryRow = style(
    blend(MENU_ITEM, {
        gridTemplateColumns: "auto minmax(0, 1fr)",
        width: "auto",
        minHeight: "40px",
        padding: "4px 10px",
    }),
);

export const urlbarHistoryFavicon = style({
    width: "14px",
    height: "14px",
    objectFit: "contain",
    color: vars.color.ash,
});

export const urlbarHistoryInfo = style({
    minWidth: 0,
    display: "grid",
    gap: "2px",
});

export const urlbarHistoryTitle = style({
    color: vars.color.firn,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    fontSize: "13px",
});

export const urlbarHistoryUrl = style(
    blend(DATA, {
        display: "block",
        fontSize: "12px",
        color: vars.color.ash,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
    }),
);

export const urlbarSuggestionDivider = style({
    height: 0,
    margin: "4px 6px",
    borderTop: SEAM,
});

/* Viewport */

export const browserViewport = style({
    minHeight: 0,
    position: "relative",
    background: SURFACE.ground,
});

export const browserFrames = style({ display: "contents" });

export const browserFrame = style({
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    border: "none",
    visibility: "hidden",
    pointerEvents: "none",
    background: SURFACE.ground,
});

export const browserFrameActive = style({
    visibility: "visible",
    pointerEvents: "auto",
});

export const browserEmpty = style(
    blend(GROUND, {
        display: "grid",
        placeContent: "center",
        justifyItems: "center",
        height: "100%",
        gap: "16px",
        color: vars.color.ash,
        fontSize: "14px",
    }),
);

globalStyle(`.${browserEmpty} p`, { margin: 0, color: vars.color.snowmelt });

export const browserEmptyButton = style(KEY_PRIMARY);
