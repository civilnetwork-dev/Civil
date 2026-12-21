import { globalStyle, style } from "@vanilla-extract/css";

import { PALETTE } from "./palette";

import {
    alpha,
    ARRIVE,
    blend,
    CHIP,
    DATA,
    DUR,
    EASE,
    GROUND,
    KEY_PRIMARY,
    KEY_QUIET,
    KEY_SECONDARY,
    PANEL,
    RADIUS,
    SEAM,
    SURFACE,
    FLOW,
} from "./material.css";
import { ANNO, FONT_SANS } from "./schematic.css";
import { trait, traits } from "./SettingControls.css";
import { vars } from "./theme.css";

/**
 * First-run setup: a calm centred column on basalt. The welcome step stands
 * open on the ground; each question and the summary sit in one seam panel.
 */

// A data URI cannot read theme variables, so the ridge takes palette hexes.
const svg = (w: number, h: number, body: string) =>
    `url("data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}' preserveAspectRatio='none'>${body}</svg>`,
    )}")`;

const RIDGE = svg(
    1200,
    120,
    `<polyline fill='none' stroke='${PALETTE.snowmelt}' stroke-opacity='.25' stroke-width='1' vector-effect='non-scaling-stroke' stroke-linejoin='round' points='0,96 90,84 160,92 250,52 310,70 380,38 450,66 540,60 640,22 700,48 780,40 860,76 940,58 1030,82 1110,64 1200,78'/>`,
);

const MOON = svg(
    8,
    8,
    `<circle cx='4' cy='4' r='4' fill='${PALETTE.calcite}'/>`,
);

export const page = style(
    blend(GROUND, {
        minHeight: "100svh",
        display: "grid",
        alignContent: "start",
        padding: "28px 24px 160px",
        backgroundImage: `${MOON}, ${RIDGE}`,
        backgroundSize: "8px 8px, 100% 120px",
        backgroundPosition: "78% calc(100% - 92px), left bottom",
        backgroundRepeat: "no-repeat",
        color: vars.color.firn,
        fontFamily: FONT_SANS,
        "@media": {
            "(max-width: 720px)": { padding: "16px 16px 120px" },
        },
    }),
);

export const top = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "16px",
    width: "100%",
    maxWidth: "640px",
    margin: "0 auto",
    animation: ARRIVE,
});

export const textKey = style(
    blend(KEY_QUIET, {
        position: "relative",
        minHeight: "32px",
        fontWeight: 500,
        selectors: {
            "&:focus-visible": {
                outline: `2px solid ${vars.color.cobalt}`,
                outlineOffset: "2px",
            },
        },
        "@media": { "(max-width: 720px)": { minHeight: "44px" } },
    }),
);

// The welcome step has no list inside it: it stands open on the ground.
const OPEN = "&:not(:has(ol)):not(:has(dl))";

export const plate = style(
    blend(PANEL, {
        width: "100%",
        maxWidth: "640px",
        margin: "clamp(28px, 8vh, 72px) auto 0",
        padding: "28px",
        animation: ARRIVE,
        selectors: {
            [OPEN]: {
                backgroundColor: "transparent",
                borderColor: "transparent",
                padding: "0",
            },
        },
        "@media": {
            "(max-width: 720px)": { padding: "20px 16px", marginTop: "16px" },
        },
    }),
);

/** Five short seam segments; done and current light cobalt, one axis. */
export const progress = style({
    display: "grid",
    gridAutoFlow: "column",
    gridAutoColumns: "minmax(0, 1fr)",
    gap: "4px",
    margin: "0 0 20px",
    padding: 0,
    listStyle: "none",
});

export const progressStep = style({
    height: "2px",
    borderRadius: RADIUS.chip,
    backgroundColor: SURFACE.seam,
    transition: `background-color ${DUR.base} ${EASE.out}`,
});

export const progressDone = style({ backgroundColor: vars.color.cobalt });

export const head = style({
    ...FLOW,
    gap: "14px",
    marginBottom: "16px",
});

export const stepLabel = style({
    ...ANNO,
    fontWeight: 650,
});

export const title = style({
    margin: 0,
    fontSize: "26px",
    fontWeight: 600,
    lineHeight: 1.15,
    letterSpacing: "-0.02em",
    textWrap: "balance",
    selectors: {
        "&:focus": { outline: "none" },
        [`${plate}:not(:has(ol)):not(:has(dl)) &`]: {
            fontSize: "clamp(40px, 6vw, 48px)",
            letterSpacing: "-0.03em",
            lineHeight: 1.08,
        },
    },
    "@media": { "(max-width: 720px)": { fontSize: "22px" } },
});

export const lede = style({
    margin: "14px 0 24px",
    maxWidth: "58ch",
    fontSize: "15px",
    lineHeight: 1.55,
    color: vars.color.snowmelt,
});

/* Choices */

export const group = style({
    margin: "0 0 20px",
    padding: 0,
    border: "none",
    minWidth: 0,
});

export const groupLegend = style({
    marginBottom: "10px",
    padding: 0,
    fontSize: "13px",
    fontWeight: 600,
    color: vars.color.firn,
});

export const cards = style({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
    gap: "8px",
});

export const card = style({
    position: "relative",
    display: "block",
    cursor: "pointer",
});

/** The real radio: invisible, still focusable and still the thing checked. */
export const cardInput = style({
    position: "absolute",
    opacity: 0,
    width: "1px",
    height: "1px",
    margin: 0,
    pointerEvents: "none",
});

export const cardFace = style({
    display: "grid",
    alignContent: "start",
    gap: "4px",
    height: "100%",
    minHeight: "44px",
    padding: "12px 14px",
    border: SEAM,
    borderRadius: RADIUS.control,
    backgroundColor: "transparent",
    color: vars.color.snowmelt,
    textAlign: "left",
    transition: `background-color ${DUR.instant} ${EASE.out}, border-color ${DUR.instant} ${EASE.out}`,
    selectors: {
        [`${card}:hover > &`]: {
            borderColor: SURFACE.seamStrong,
            backgroundColor: alpha(vars.color.stratum, 70),
        },
        [`${cardInput}:checked + &`]: {
            backgroundColor: alpha(vars.color.cobalt, 14),
            borderColor: alpha(vars.color.cobalt, 70),
            color: vars.color.firn,
        },
        [`${cardInput}:focus-visible + &`]: {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "2px",
        },
    },
});

export const cardTitle = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "8px",
    fontSize: "14px",
    fontWeight: 560,
    color: vars.color.firn,
});

export const cardNote = style({
    ...ANNO,
    fontWeight: 400,
    lineHeight: 1.45,
});

// A card is too narrow for the traits' two columns: each trait becomes one
// line of text, its name leading.
globalStyle(`${cardNote} ${traits}`, { display: "block" });
globalStyle(`${cardNote} ${trait}`, { display: "block" });

export const cardMark = style({
    color: vars.color.cobalt,
    opacity: 0,
    transition: `opacity ${DUR.instant} ${EASE.out}`,
    selectors: {
        [`${cardInput}:checked + ${cardFace} &`]: { opacity: 1 },
    },
});

/** "Suggested" / "Picked for you": a juniper-tint chip, sentence case. */
export const suggested = style({
    ...ANNO,
    justifySelf: "start",
    padding: "1px 6px",
    border: `1px solid ${alpha(vars.color.juniper, 45)}`,
    borderRadius: RADIUS.chip,
    backgroundColor: alpha(vars.color.juniper, 14),
    color: vars.color.juniper,
    fontWeight: 560,
    lineHeight: 1.5,
});

export const why = style({
    ...ANNO,
    margin: "12px 0 0",
    fontSize: "13px",
    fontWeight: 400,
    lineHeight: 1.5,
});

/* Advanced */

export const advanced = style({
    marginTop: "10px",
    borderTop: SEAM,
});

export const advancedSummary = style({
    ...ANNO,
    ...FLOW,
    gap: "6px",
    minHeight: "32px",
    padding: "8px 0 4px",
    cursor: "pointer",
    transition: `color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:hover": { color: vars.color.firn },
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "2px",
        },
        "&::-webkit-details-marker": { display: "none" },
    },
    "@media": { "(max-width: 720px)": { minHeight: "44px" } },
});

export const advancedMark = style({
    transform: "rotate(-90deg)",
    transition: `transform ${DUR.base} ${EASE.out}`,
    selectors: { [`${advanced}[open] &`]: { transform: "none" } },
});

/* Footer */

// Back at the start, the step keys at the end (the welcome step has only
// its keys, which then sit at the start).
export const footer = style({
    ...FLOW,
    justifyContent: "space-between",
    gap: "12px",
    marginTop: "24px",
});

export const keys = style({ ...FLOW, gap: "8px" });

export const footerEnd = style({ ...FLOW, gap: "12px" });

const KEY_FOCUS = {
    selectors: {
        "&:focus-visible": {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "2px",
        },
    },
    "@media": { "(max-width: 720px)": { minHeight: "44px" } },
} as const;

export const back = style(blend(KEY_SECONDARY, KEY_FOCUS));

export const next = style(blend(KEY_PRIMARY, KEY_FOCUS));

/* Summary */

export const summary = style({
    margin: "0 0 4px",
    display: "grid",
    gap: 0,
    borderTop: SEAM,
});

export const summaryRow = style({
    display: "grid",
    gridTemplateColumns: "minmax(120px, 190px) 1fr",
    gap: "4px 16px",
    padding: "11px 0",
    borderBottom: SEAM,
    "@media": {
        "(max-width: 600px)": { gridTemplateColumns: "1fr" },
    },
});

export const summaryName = style({
    ...ANNO,
    paddingTop: "2px",
});

export const summaryValue = style({
    ...DATA,
    margin: 0,
    display: "grid",
    gap: "4px",
    color: vars.color.firn,
});

export const busy = style(
    blend(CHIP, {
        ...ANNO,
        ...DATA,
        minHeight: "24px",
        padding: "0 8px",
        cursor: "default",
        selectors: { "&:hover": { color: vars.color.snowmelt } },
    }),
);
