import { globalStyle, keyframes, style } from "@vanilla-extract/css";

import {
    ARRIVE,
    cells,
    blend,
    CHIP,
    CHIP_ON,
    DUR,
    EASE,
    FIELD,
    FLOW,
    hitArea,
    KEY_DANGER,
    KEY_DANGER_ARMED,
    KEY_SECONDARY,
    LEAD_FILL,
    SEAM,
    SURFACE,
} from "./material.css";
import { vars } from "./theme.css";

/**
 * Shared interior-page primitives for Icefield Console: type faces, seam
 * rules, filter chips, fields, switches and the armed destructive key.
 */

/**
 * Recursive is one variable family whose `MONO` axis turns the sans into a
 * mono on the same skeleton, so both stacks lead with it. A mono element also
 * needs `MONO_TYPE` (or the `DATA` recipe) to set the axis; the family alone
 * draws the sans.
 */
export const FONT_SANS =
    '"Recursive Variable", ui-sans-serif, system-ui, sans-serif';

export const FONT_MONO =
    '"Recursive Variable", ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

export const MONO_TYPE = {
    fontFamily: FONT_MONO,
    fontVariationSettings: '"MONO" 1, "CASL" 0',
    fontVariantNumeric: "tabular-nums",
} as const;

/* Rules */

export const RULE = {
    hair: SEAM,
    major: `1px solid ${vars.color.talus}`,
    accent: `1px solid ${vars.color.cobalt}`,
} as const;

/* Annotation tier */

export const ANNO = {
    fontFamily: FONT_SANS,
    fontSize: "12px",
    fontWeight: 450,
    letterSpacing: "0.005em",
    fontVariantNumeric: "tabular-nums",
    color: vars.color.snowmelt,
} as const;

export const anno = style({ ...ANNO });

export const annoMuted = style({ ...ANNO, color: vars.color.ash });

export const emptyState = style({
    display: "grid",
    justifyItems: "center",
    textAlign: "center",
    textWrap: "balance",
    gap: "16px",
    maxWidth: "44ch",
    margin: "0 auto",
    padding: "clamp(48px, 11svh, 112px) 16px 40px",
    lineHeight: 1.55,
    color: vars.color.snowmelt,
});

globalStyle(`${emptyState} > :last-child`, { fontSize: "14px" });

export const emptyAction = style(blend(KEY_SECONDARY));

export const lede = style({
    maxWidth: "62ch",
    margin: "0 0 24px",
    fontSize: "15px",
    lineHeight: 1.55,
    color: vars.color.snowmelt,
});

/* Filter chips */

export const chips = style({
    ...cells("112px"),
    gap: "6px",
    marginBottom: "18px",
});

export const chip = style(
    blend(CHIP, {
        textDecoration: "none",
        "@media": { "(max-width: 600px)": { minHeight: "40px" } },
        selectors: {
            '&[aria-pressed="true"]': CHIP_ON,
        },
    }),
);

/* Sheet */

export const sheet = style({
    maxWidth: "1080px",
    margin: "0 auto",
    padding: "clamp(28px, 5vh, 48px) clamp(20px, 4vw, 48px) 80px",
    color: vars.color.firn,
    "@media": {
        "screen and (max-width: 720px)": { padding: "20px 16px 48px" },
    },
});

export const sheetBody = style({
    position: "relative",
});

// One authored arrival per page: sections rise in 40ms apart, capped at the
// fifth so a long page is whole within half a second.
globalStyle(`.${sheetBody} > *`, { animation: ARRIVE });
for (let i = 2; i <= 5; i++) {
    globalStyle(`.${sheetBody} > :nth-child(${i})`, {
        animationDelay: `${(i - 1) * 40}ms`,
    });
}
globalStyle(`.${sheetBody} > :nth-child(n + 6)`, { animationDelay: "160ms" });

/* Title block */

export const titleBlock = style({
    display: "grid",
    gap: "8px",
    paddingBottom: "20px",
    marginBottom: "24px",
    borderBottom: SEAM,
});

export const titleBlockTop = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    alignItems: "center",
    gap: "16px",
    "@media": {
        "(max-width: 600px)": { gridTemplateColumns: "minmax(0, 1fr)" },
    },
});

export const titleBlockEyebrow = style({ ...ANNO });

export const titleBlockMark = style({ display: "none" });

export const titleBlockHead = style({
    ...FLOW,
    gridTemplateColumns: "auto minmax(0, 1fr)",
    gap: "14px",
    minWidth: 0,
});

export const titleBlockTitle = style({
    margin: 0,
    fontSize: "clamp(24px, 2.6vw, 28px)",
    fontWeight: 600,
    lineHeight: 1.15,
    letterSpacing: "-0.02em",
    overflowWrap: "anywhere",
    textWrap: "balance",
    color: vars.color.firn,
});

export const titleBlockIdent = style({
    display: "grid",
    gap: "4px",
    minWidth: 0,
});

export const titleBlockMeta = style({ ...ANNO, color: vars.color.ash });

export const titleBlockActions = style({
    ...FLOW,
    gap: "8px",
});

/* Destructive key: dashed at rest, solid wine once armed */

export const clearKey = style(blend(KEY_DANGER, { gap: "6px" }));

export const clearKeyArmed = style(KEY_DANGER_ARMED);

/* Seam rule */

const ruleDraw = keyframes({
    from: { transform: "scaleX(0)" },
});

// The line takes whatever the label and caps leave; caps only ship in tests
// and the kit, so each combination gets its own tracks.
export const ruleRow = style({
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    alignItems: "center",
    gap: "10px",
    width: "100%",
});

const ruleSvgBase = {
    width: "100%",
    height: "1px",
    display: "block",
    overflow: "visible",
    transformOrigin: "left center",
    animation: `${ruleDraw} 520ms ${EASE.out} backwards`,
} as const;

export const ruleLine = style({
    ...ruleSvgBase,
    stroke: SURFACE.seam,
    strokeWidth: 1,
});

export const ruleLineMajor = style({
    ...ruleSvgBase,
    stroke: vars.color.talus,
    strokeWidth: 1,
});

export const ruleLabel = style({
    ...ANNO,
    fontWeight: 650,
    whiteSpace: "nowrap",
    color: vars.color.snowmelt,
});

/** A rule's end stop: a 3px square on the seam, cobalt like seam light. */
export const ruleCap = style({
    width: "3px",
    height: "3px",
    backgroundColor: vars.color.cobalt,
});

globalStyle(`${ruleRow}:has(> .${ruleLabel})`, {
    gridTemplateColumns: "max-content minmax(0, 1fr)",
});
globalStyle(`${ruleRow}:has(> .${ruleCap})`, {
    gridTemplateColumns: "max-content minmax(0, 1fr) max-content",
});
globalStyle(`${ruleRow}:has(> .${ruleLabel}):has(> .${ruleCap})`, {
    gridTemplateColumns: "max-content max-content minmax(0, 1fr) max-content",
});

/* Accessibility utilities */

export const srOnly = style({
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: 0,
    margin: "-1px",
    overflow: "hidden",
    clip: "rect(0, 0, 0, 0)",
    whiteSpace: "nowrap",
    borderWidth: 0,
});

/* Unfold */

export const unfold = style({
    position: "relative",
});

export const unfoldTrigger = style({
    display: "block",
    width: "100%",
    padding: 0,
    background: "none",
    border: "none",
    color: "inherit",
    font: "inherit",
    textAlign: "inherit",
    cursor: "pointer",
});

export const unfoldRegion = style({
    display: "grid",
    gridTemplateRows: "0fr",
    overflow: "hidden",
    transition: `grid-template-rows ${DUR.base} ${EASE.exit}`,
});

export const unfoldRegionOpen = style([
    unfoldRegion,
    {
        gridTemplateRows: "1fr",
        transition: `grid-template-rows ${DUR.travel} ${EASE.out}`,
    },
]);

// The contents fade in behind the opening edge and out ahead of the closing
// one, so text never clips mid-line against the moving floor.
export const unfoldInner = style({
    minHeight: 0,
    opacity: 0,
    transition: `opacity ${DUR.instant} ${EASE.exit}`,
    selectors: {
        [`${unfoldRegionOpen} > &`]: {
            opacity: 1,
            transition: `opacity ${DUR.base} ${EASE.out} 60ms`,
        },
    },
});

export const unfoldContent = style({
    paddingTop: "8px",
    marginTop: "6px",
    borderTop: SEAM,
});

/* Field */

export const inputRow = style(
    blend(FIELD, LEAD_FILL, {
        gap: "10px",
        minHeight: "40px",
        padding: "0 12px",
    }),
);

export const inputLabel = style({
    ...ANNO,
    whiteSpace: "nowrap",
    minWidth: "92px",
});

export const inputControl = style({
    minWidth: 0,
    alignSelf: "stretch",
    background: "none",
    border: "none",
    outline: "none",
    fontFamily: FONT_SANS,
    fontSize: "14px",
    color: vars.color.firn,
    caretColor: vars.color.cobalt,
    "::placeholder": { color: vars.color.ash, opacity: 1 },
    selectors: { "&:focus-visible": { outline: "none" } },
});

export const inputIcon = style({
    color: vars.color.ash,
    transition: `color ${DUR.instant} ${EASE.out}`,
    selectors: { ":focus-within > &": { color: vars.color.cobalt } },
});

export const inputClear = style({
    position: "relative",
    display: "grid",
    placeItems: "center",
    width: "22px",
    height: "22px",
    padding: 0,
    border: "none",
    borderRadius: "2px",
    background: "none",
    color: vars.color.ash,
    cursor: "pointer",
    transition: `color ${DUR.instant} ${EASE.out}, background-color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&::after": hitArea(),
        "&:hover": {
            color: vars.color.firn,
            backgroundColor: SURFACE.raised,
        },
    },
});

export const inputHint = style({
    ...ANNO,
    color: vars.color.wine,
    display: "block",
    marginTop: "6px",
});

export const divider = style({
    width: "100%",
    height: "1px",
    backgroundColor: SURFACE.seam,
});

/* Switch: a square thumb that travels its track and docks */

export const toggle = style({
    position: "relative",
    display: "inline-grid",
    alignItems: "center",
    width: "34px",
    height: "18px",
    cursor: "pointer",
    selectors: { "&::after": hitArea(40) },
});

export const toggleInput = style({
    position: "absolute",
    inset: 0,
    zIndex: 1,
    width: "100%",
    height: "100%",
    margin: 0,
    opacity: 0,
    cursor: "pointer",
});

export const toggleTrack = style({
    position: "absolute",
    inset: 0,
    borderRadius: "3px",
    backgroundColor: vars.color.scree,
    boxShadow: `inset 0 0 0 1px ${vars.color.talus}`,
    transition: `background-color ${DUR.base} ${EASE.out}, box-shadow ${DUR.base} ${EASE.out}`,
    selectors: {
        [`${toggleInput}:checked ~ &`]: {
            backgroundColor: vars.color.cobalt,
            boxShadow: `inset 0 0 0 1px ${vars.color.cobalt}`,
        },
        [`${toggleInput}:focus-visible ~ &`]: {
            outline: `2px solid ${vars.color.cobalt}`,
            outlineOffset: "2px",
        },
        [`${toggle}:hover > ${toggleInput}:not(:checked) ~ &`]: {
            boxShadow: `inset 0 0 0 1px ${vars.color.ash}`,
        },
    },
});

export const toggleThumb = style({
    position: "absolute",
    top: "3px",
    left: "3px",
    width: "12px",
    height: "12px",
    borderRadius: "2px",
    backgroundColor: vars.color.snowmelt,
    transition: `transform ${DUR.travel} ${EASE.travel}, background-color ${DUR.base} ${EASE.out}`,
    selectors: {
        [`${toggleInput}:checked ~ &`]: {
            transform: "translateX(16px)",
            backgroundColor: vars.color.basalt,
        },
    },
});

// The elements that are data by definition get the mono axis without each
// stylesheet having to ask for it.
globalStyle("code, kbd, samp, pre", MONO_TYPE);
