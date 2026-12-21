import { style } from "@vanilla-extract/css";

import { ARRIVE, blend, DATA, GROUND, KEY_PRIMARY } from "./material.css";
import { FONT_SANS } from "./schematic.css";
import { vars } from "./theme.css";

export const notFoundRoot = style(
    blend(GROUND, {
        display: "grid",
        placeContent: "center",
        justifyItems: "center",
        width: "100%",
        minHeight: "100vh",
        overflow: "hidden",
    }),
);

export const notFoundContent = style({
    display: "grid",
    justifyItems: "center",
    gap: "12px",
    textAlign: "center",
    fontFamily: FONT_SANS,
    color: vars.color.firn,
    padding: "24px",
    animation: ARRIVE,
});

export const notFoundTitle = style({
    ...DATA,
    margin: 0,
    fontSize: "96px",
    fontWeight: 600,
    lineHeight: 1,
    color: vars.color.ash,
});

export const notFoundSubtitle = style({
    margin: 0,
    color: vars.color.snowmelt,
    fontSize: "16px",
});

export const notFoundHomeLink = style(
    blend(KEY_PRIMARY, { marginTop: "12px", textDecoration: "none" }),
);
