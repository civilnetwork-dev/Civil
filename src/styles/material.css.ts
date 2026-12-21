/**
 * Icefield Console: the shared surfaces, controls and motion for Civil Proxy.
 *
 * Graphite panels split by hairline seams; colour only where it carries
 * state; one cobalt accent. Every recipe here is a plain style object that a
 * component's own `.css.ts` spreads in with `blend()`, so each element keeps a
 * single class (DESIGN.md, Material and shape).
 *
 * Consumed by other `.css.ts` modules only (never imported directly by
 * components), so helper functions here are never serialized by
 * vanilla-extract.
 */

import { keyframes, type StyleRule } from "@vanilla-extract/css";

import { vars } from "./theme.css";

/* Motion */

export const EASE = {
    /** Arrivals: quick off the mark, long quiet settle. */
    out: "cubic-bezier(0.22, 1, 0.36, 1)",
    /**
     * One-axis travel (seam light, switch thumbs, tab inserts): slow off the
     * mark, then it docks hard, like a carriage meeting its stop.
     */
    travel: "cubic-bezier(0.6, 0, 0.15, 1)",
    /** Leaving: accelerates away, always shorter than the arrival. */
    exit: "cubic-bezier(0.4, 0, 1, 1)",
} as const;

export const DUR = {
    instant: "90ms",
    quick: "140ms",
    base: "200ms",
    travel: "360ms",
    draw: "1400ms",
} as const;

/* Colour and layout utilities */

const { basalt, stratum, talus, ash, snowmelt, firn, cobalt, wine } =
    vars.color;

export const mix = (a: string, pct: number, b: string) =>
    `color-mix(in oklab, ${a} ${pct}%, ${b})`;

export const alpha = (color: string, pct: number) =>
    `color-mix(in srgb, ${color} ${pct}%, transparent)`;

export const hitArea = (size = 24) =>
    ({
        content: '""',
        position: "absolute",
        top: "50%",
        left: "50%",
        width: `max(100%, ${size}px)`,
        height: `max(100%, ${size}px)`,
        transform: "translate(-50%, -50%)",
    }) as const;

/**
 * Merges style rules for `style()`, including `selectors` and `@media` maps
 * key by key, so recipes spread onto single-class elements cleanly.
 */
export function blend(...rules: StyleRule[]): StyleRule {
    type Entries = Record<string, object>;
    const out: StyleRule = {};
    const selectors: Entries = {};
    const media: Entries = {};
    const merge = (into: Entries, from: Entries = {}) => {
        for (const [key, value] of Object.entries(from)) {
            into[key] = { ...into[key], ...value };
        }
    };
    for (const rule of rules) {
        Object.assign(out, rule);
        merge(selectors, rule.selectors);
        merge(media, rule["@media"]);
    }
    return { ...out, selectors, "@media": media };
}

/* Surfaces, seams, shape */

export const SURFACE = {
    ground: basalt,
    /** Persistent panels: the rail, the toolbar, the New Tab side panel. */
    panel: mix(stratum, 40, basalt),
    /** One step up: menus, hovered rows, the active tab. */
    raised: stratum,
    /** Fields and wells sit below the panel they are cut into. */
    inset: basalt,
    seam: mix(talus, 62, basalt),
    seamStrong: talus,
} as const;

export const RADIUS = {
    chip: "2px",
    control: "4px",
    panel: "6px",
} as const;

export const SHADOW = {
    /** The one shadow: menus and popovers, with real offset and falloff. */
    float: `0 10px 28px -8px ${alpha(basalt, 80)}, 0 2px 6px ${alpha(basalt, 50)}`,
} as const;

export const SEAM = `1px solid ${SURFACE.seam}`;

export const PANEL: StyleRule = {
    backgroundColor: SURFACE.panel,
    border: SEAM,
    borderRadius: RADIUS.panel,
};

/** A panel's own header: a quiet sentence-case label, never a kicker. */
export const PANEL_HEAD: StyleRule = {
    fontSize: "12px",
    fontWeight: 650,
    lineHeight: 1.3,
    letterSpacing: "0.005em",
    color: snowmelt,
};

/** Figures, hostnames, timestamps: mono, tabular, one step quieter. */
export const DATA: StyleRule = {
    fontVariationSettings: '"MONO" 1, "CASL" 0',
    fontVariantNumeric: "tabular-nums",
    fontSize: "12.5px",
    letterSpacing: 0,
};

/* Layout: grid only (no flex boxes anywhere) */

/** A row of content-sized items, packed to the start. */
export const FLOW: StyleRule = {
    display: "grid",
    gridAutoFlow: "column",
    alignItems: "center",
    justifyContent: "start",
};

/**
 * A row whose first child (icon or label) sizes to content and whose second
 * takes the rest; any further children get their own content-sized columns.
 */
export const LEAD_FILL: StyleRule = {
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr)",
    gridAutoFlow: "column",
    gridAutoColumns: "auto",
    alignItems: "center",
};

/** Items that wrap onto new lines, in equal cells at least `min` wide. */
export const cells = (min: string): StyleRule => ({
    display: "grid",
    gridTemplateColumns: `repeat(auto-fill, minmax(min(${min}, 100%), 1fr))`,
});

/* Keys (buttons) */

const KEY_BASE: StyleRule = {
    position: "relative",
    display: "inline-grid",
    gridAutoFlow: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "8px",
    minHeight: "32px",
    padding: "0 14px",
    border: "1px solid transparent",
    borderRadius: RADIUS.control,
    font: "inherit",
    fontSize: "13px",
    fontWeight: 560,
    lineHeight: 1,
    whiteSpace: "nowrap",
    cursor: "pointer",
    userSelect: "none",
    transition: [
        `background-color ${DUR.instant} ${EASE.out}`,
        `border-color ${DUR.instant} ${EASE.out}`,
        `color ${DUR.instant} ${EASE.out}`,
        `transform ${DUR.instant} ${EASE.out}`,
    ].join(", "),
    selectors: {
        "&:active:not(:disabled)": { transform: "translateY(1px)" },
        "&:disabled": { cursor: "not-allowed", opacity: 0.45 },
    },
};

export const KEY_PRIMARY = blend(KEY_BASE, {
    backgroundColor: cobalt,
    color: basalt,
    selectors: {
        "&:hover:not(:disabled)": { backgroundColor: mix(cobalt, 86, firn) },
        "&:active:not(:disabled)": { backgroundColor: mix(cobalt, 88, basalt) },
    },
});

export const KEY_SECONDARY = blend(KEY_BASE, {
    backgroundColor: "transparent",
    borderColor: SURFACE.seamStrong,
    color: snowmelt,
    selectors: {
        "&:hover:not(:disabled)": {
            backgroundColor: SURFACE.raised,
            borderColor: ash,
            color: firn,
        },
    },
});

export const KEY_QUIET = blend(KEY_BASE, {
    backgroundColor: "transparent",
    color: snowmelt,
    padding: "0 10px",
    selectors: {
        "&:hover:not(:disabled)": {
            backgroundColor: SURFACE.raised,
            color: firn,
        },
    },
});

/** Square icon key: toolbar buttons, close buttons, row actions. */
export const KEY_ICON = blend(KEY_QUIET, {
    width: "32px",
    height: "32px",
    minHeight: 0,
    padding: 0,
    color: ash,
    selectors: {
        "&:hover:not(:disabled)": { color: firn },
    },
});

/** Destructive at rest: dashed wine outline, kept apart from its neighbours. */
export const KEY_DANGER = blend(KEY_BASE, {
    backgroundColor: "transparent",
    border: `1px dashed ${alpha(wine, 70)}`,
    color: wine,
    selectors: {
        "&:hover:not(:disabled)": {
            backgroundColor: alpha(wine, 10),
            borderColor: wine,
        },
    },
});

/** Armed: the second press removes; the label says what. */
export const KEY_DANGER_ARMED: StyleRule = {
    backgroundColor: wine,
    borderStyle: "solid",
    borderColor: wine,
    color: basalt,
    selectors: {
        "&:hover:not(:disabled)": { backgroundColor: mix(wine, 88, firn) },
    },
};

/* Fields */

export const FIELD_FOCUS: StyleRule = {
    borderColor: cobalt,
    boxShadow: `inset 0 0 0 1px ${cobalt}`,
};

export const FIELD: StyleRule = {
    minHeight: "34px",
    padding: "0 10px",
    backgroundColor: SURFACE.inset,
    border: SEAM,
    borderRadius: RADIUS.control,
    color: firn,
    font: "inherit",
    fontSize: "13px",
    caretColor: cobalt,
    transition: `border-color ${DUR.instant} ${EASE.out}, box-shadow ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&::placeholder": { color: ash, opacity: 1 },
        "&:hover": { borderColor: SURFACE.seamStrong },
        "&:focus, &:focus-within": FIELD_FOCUS,
        "&:focus-visible": { outline: "none" },
    },
};

/* Chips */

export const CHIP: StyleRule = {
    display: "inline-grid",
    gridAutoFlow: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "6px",
    minHeight: "28px",
    padding: "0 10px",
    backgroundColor: "transparent",
    border: SEAM,
    borderRadius: RADIUS.chip,
    color: snowmelt,
    font: "inherit",
    fontSize: "12.5px",
    fontWeight: 520,
    cursor: "pointer",
    transition: `background-color ${DUR.instant} ${EASE.out}, border-color ${DUR.instant} ${EASE.out}, color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:hover": { borderColor: SURFACE.seamStrong, color: firn },
    },
};

export const CHIP_ON: StyleRule = {
    backgroundColor: alpha(cobalt, 14),
    borderColor: alpha(cobalt, 70),
    color: firn,
};

/* Rows and lists */

export const ROW: StyleRule = {
    ...LEAD_FILL,
    position: "relative",
    gap: "12px",
    minHeight: "40px",
    padding: "6px 12px",
    borderBottom: SEAM,
    color: snowmelt,
    transition: `background-color ${DUR.instant} ${EASE.out}, color ${DUR.instant} ${EASE.out}`,
    selectors: {
        "&:last-child": { borderBottomColor: "transparent" },
        "&:hover": { backgroundColor: alpha(stratum, 70), color: firn },
    },
};

/** A small status dot; pair it with a word, never colour alone. */
export const statusDot = (color: string): StyleRule => ({
    width: "6px",
    height: "6px",
    borderRadius: "50%",
    backgroundColor: color,
});

/* Menus and popovers */

const menuDrop = keyframes({
    from: { opacity: 0, transform: "translate3d(0, -4px, 0)" },
});

/** Menus arrive with a 4px drop on the arrival curve. */
export const MENU_IN = `${menuDrop} ${DUR.quick} ${EASE.out} backwards`;

export const MENU: StyleRule = {
    padding: "4px",
    backgroundColor: SURFACE.raised,
    border: `1px solid ${SURFACE.seamStrong}`,
    borderRadius: RADIUS.panel,
    boxShadow: SHADOW.float,
    animation: MENU_IN,
};

export const MENU_ITEM: StyleRule = {
    ...FLOW,
    gap: "10px",
    width: "100%",
    minHeight: "30px",
    padding: "0 10px",
    border: 0,
    borderRadius: RADIUS.control,
    backgroundColor: "transparent",
    color: snowmelt,
    font: "inherit",
    fontSize: "13px",
    textAlign: "left",
    cursor: "pointer",
    selectors: {
        "&:hover, &:focus-visible, &[data-active]": {
            backgroundColor: mix(talus, 55, stratum),
            color: firn,
            outline: "none",
        },
    },
};

/* Arrival */

const arriveIn = keyframes({
    from: { opacity: 0, transform: "translate3d(0, 8px, 0)" },
});

/** Page content arrives once: an 8px rise and fade on the arrival curve. */
export const ARRIVE = `${arriveIn} 420ms ${EASE.out} backwards`;

/** Staggers `ARRIVE` across a container's children, capped at the fifth. */
export const ARRIVE_STAGGER: StyleRule = {
    animation: ARRIVE,
    animationDelay: "calc(min(sibling-index(), 5) * 40ms)",
};

/* Ground */

export const GROUND: StyleRule = {
    position: "relative",
    backgroundColor: SURFACE.ground,
};
