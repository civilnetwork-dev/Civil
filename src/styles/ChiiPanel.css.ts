import { style } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    DUR,
    EASE,
    KEY_ICON,
    SEAM,
    SURFACE,
} from "./material.css";
import { vars } from "./theme.css";

/**
 * Docked Chii devtools: a graphite panel under a seam header bar; the resize
 * handle is a 4px hit zone whose seam turns cobalt on hover and drag.
 */
export const panel = style({
    position: "absolute",
    zIndex: 10,
    backgroundColor: SURFACE.ground,
    overflow: "hidden",
});

// Four dock keys, the spacer's free track, then detach and close.
export const toolbar = style({
    display: "grid",
    gridTemplateColumns: "repeat(4, auto) minmax(0, 1fr) auto auto",
    alignItems: "center",
    gap: "4px",
    padding: "0 8px",
    backgroundColor: SURFACE.panel,
    borderBottom: SEAM,
    minHeight: "36px",
});

export const toolbarSpacer = style({ minWidth: 0 });

const dockKey = blend(KEY_ICON, {
    width: "28px",
    height: "28px",
    selectors: {
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "-2px",
        },
    },
});

export const dockBtn = style(dockKey);

export const dockBtnActive = style({
    backgroundColor: alpha(vars.color.cobalt, 14),
    color: vars.color.cobalt,
    selectors: {
        "&:hover:not(:disabled)": {
            backgroundColor: alpha(vars.color.cobalt, 20),
            color: vars.color.cobalt,
        },
    },
});

export const detachBtn = style(dockKey);

export const closeBtn = style(
    blend(dockKey, {
        selectors: {
            "&:hover:not(:disabled)": { color: vars.color.wine },
        },
    }),
);

// A 4px hit zone; the seam itself is drawn as a 1px line inside it.
const grip = {
    backgroundColor: "transparent",
    transition: `background-color ${DUR.instant} ${EASE.out}, box-shadow ${DUR.instant} ${EASE.out}`,
} as const;

export const dividerHoriz = style({
    ...grip,
    width: "100%",
    height: "4px",
    cursor: "row-resize",
    boxShadow: `inset 0 -1px 0 ${SURFACE.seam}`,
    selectors: {
        "&:hover": { boxShadow: `inset 0 -1px 0 ${vars.color.cobalt}` },
    },
});

export const dividerVert = style({
    ...grip,
    width: "4px",
    height: "100%",
    cursor: "col-resize",
    boxShadow: `inset -1px 0 0 ${SURFACE.seam}`,
    selectors: {
        "&:hover": { boxShadow: `inset -1px 0 0 ${vars.color.cobalt}` },
    },
});

export const dividerDragging = style({
    boxShadow: `inset 0 0 0 4px ${vars.color.cobalt} !important`,
});

export const devtoolsFrame = style({
    width: "100%",
    height: "100%",
    border: "none",
    minHeight: 0,
    minWidth: 0,
    display: "block",
});
