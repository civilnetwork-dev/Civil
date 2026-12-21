import { style, styleVariants } from "@vanilla-extract/css";

import {
    alpha,
    ARRIVE,
    blend,
    GROUND,
    KEY_SECONDARY,
    PANEL,
    RADIUS,
    SEAM,
    statusDot,
} from "./material.css";
import { ANNO } from "./schematic.css";
import { vars } from "./theme.css";

/**
 * The stop card: one centred panel. h1 first, then a status chip (sandstone
 * restricted, wine banned), body text, a seam-divided action row.
 */

export const root = style(
    blend(GROUND, {
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "40px 24px",
    }),
);

export const plate = style(
    blend(PANEL, {
        width: "100%",
        maxWidth: "560px",
        padding: "32px",
        animation: ARRIVE,
    }),
);

export const mark = style({ marginBottom: "18px" });

export const title = style({
    margin: 0,
    fontSize: "28px",
    fontWeight: 600,
    lineHeight: 1.15,
    letterSpacing: "-0.02em",
    color: vars.color.firn,
});

const TONE = {
    restricted: vars.color.sandstone,
    banned: vars.color.wine,
} as const;

export const statusTag = styleVariants(TONE, color => ({
    display: "inline-grid",
    gridAutoFlow: "column",
    alignItems: "center",
    gap: "6px",
    marginTop: "12px",
    minHeight: "22px",
    padding: "0 8px",
    borderRadius: RADIUS.chip,
    border: `1px solid ${alpha(color, 45)}`,
    backgroundColor: alpha(color, 12),
    color,
    fontSize: "12px",
    fontWeight: 560,
    selectors: { "&::before": { content: '""', ...statusDot(color) } },
}));

export const reason = style({
    margin: "16px 0 0",
    fontSize: "14px",
    lineHeight: 1.6,
    color: vars.color.snowmelt,
});

export const actions = style({
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr)",
    alignItems: "center",
    gap: "12px",
    margin: "24px 0 0",
    paddingTop: "16px",
    borderTop: SEAM,
});

export const note = style({
    ...ANNO,
    color: vars.color.snowmelt,
    justifySelf: "end",
    textAlign: "right",
});

export const link = style(blend(KEY_SECONDARY, { textDecoration: "none" }));
