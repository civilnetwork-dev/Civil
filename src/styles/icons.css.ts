import {
    type CSSProperties,
    globalStyle,
    keyframes,
    style,
} from "@vanilla-extract/css";

import { type Morph, smil } from "./morph";

import { DUR, EASE } from "./material.css";
import { vars } from "./theme.css";

export const icon = style({
    display: "inline-block",
    verticalAlign: "middle",
    overflow: "visible",
});

// The hover lift uses the arrival curve, the same one keys and rows use.
const LAYER_MOTION = `transform ${DUR.base} ${EASE.out}`;

/**
 * The extrusion: the glyph again, heavier and sunk toward basalt, sitting a
 * little down and right of the face. Offsets are in the 16-unit grid. Every
 * glyph is solid, so "heavier" is the shape plus a hairline outline.
 */
export const depth = style({
    color: `color-mix(in oklab, currentColor 38%, ${vars.color.basalt})`,
    // A heavier copy of the stroke, sunk toward basalt: the solid's side.
    strokeWidth: 2.3,
    transform: "translate(0.45px, 0.7px)",
});

/** The lit rim: a firn-warmed copy peeking out on the upper-left edges. */
export const rim = style({
    color: `color-mix(in srgb, color-mix(in oklab, currentColor 45%, ${vars.color.firn}) 55%, transparent)`,
    transform: "translate(-0.35px, -0.45px)",
    transition: LAYER_MOTION,
});

export const face = style({ transition: LAYER_MOTION });

// Animate the drawing, never its layout box. Parent focus makes the same
// feedback available to keyboard users. No timers or idle animation.
globalStyle(`.${icon} > g > path`, { transformOrigin: "8px 8px" });

const CONTROL = `:is(button, a, summary, [role="button"], [role="tab"])`;
const PARENT_HOVER =
    "(hover: hover) and (prefers-reduced-motion: no-preference)";

/**
 * Lift: face and rim rise toward the viewer while the extrusion stays, on the
 * glyph's own hover, its control's keyboard focus, or its control's hover.
 */
const lifts = [
    [face, "translate(-0.35px, -0.5px)"],
    [rim, "translate(-0.7px, -0.95px)"],
] as const;
for (const [layer, transform] of lifts) {
    globalStyle(
        `${CONTROL}:focus-visible .${icon} > .${layer}, .${icon}:hover > .${layer}`,
        {
            transform,
            "@media": {
                "(prefers-reduced-motion: reduce)": { transform: "none" },
            },
        },
    );
    globalStyle(`${CONTROL}:not(:disabled):hover .${icon} > .${layer}`, {
        "@media": { [PARENT_HOVER]: { transform } },
    });
}

/* -------------------------------------------------------------------- */
/* Gestures                                                              */
/* -------------------------------------------------------------------- */

type Frames = Record<string, CSSProperties>;

/** The same transform at each keyframe offset. */
const at = (frames: Record<string, string>): Frames =>
    Object.fromEntries(
        Object.entries(frames).map(([k, transform]) => [k, { transform }]),
    );

/** Travel out to a pose, hold it a beat, travel home. */
const dip = (transform: string): Frames =>
    at({ "38%": transform, "62%": transform });

/** One clean turn to a pose that maps the glyph onto itself. */
const turn = (transform: string): Frames => at({ "100%": transform });

type Gesture = {
    frames: Frames;
    /** Milliseconds. */
    ms?: number;
    /** Extra milliseconds after hover intent, to stagger parts. */
    delay?: number;
    origin?: string;
};

/** The same gesture on each of a glyph's numbered parts. */
const parts = (count: number, gesture: Gesture) =>
    Object.fromEntries(
        Array.from({ length: count }, (_, i) => [String(i + 1), gesture]),
    );

/**
 * Each glyph's own act, played once when the glyph or its control is hovered
 * or keyboard-focused, on all three layers at once so the solid moves as one
 * piece. An act is one gesture on one idea: an arrow nudges its way and
 * holds, a reload or a close makes one clean turn, a lid lifts, a hand goes
 * round. Every leg runs on the travel curve, slow off the mark and docking
 * hard, like the seam light; nothing bounces, wobbles or overshoots. Part
 * numbers are the glyph's `<path>` order in components/icons; offsets are in
 * its 16-unit grid.
 *
 * Every act starts and ends at rest. A part shows the glyph as drawn while it
 * waits out the hover intent and again once its act is over, so a first or
 * last pose anywhere else would jump; and reduced motion collapses each act to
 * its last frame. Turns end on a pose that maps the glyph onto itself.
 */
const gestures: Record<string, Record<string, Gesture>> = {
    left: parts(2, { frames: dip("translateX(-2px)") }),
    right: parts(2, { frames: dip("translateX(2px)") }),
    down: { "1": { frames: dip("translateY(2px)") } },
    upload: { "1": { frames: dip("translateY(-2px)") } },
    refresh: parts(2, { ms: 600, frames: turn("rotate(360deg)") }),
    spinner: { "1": { ms: 600, frames: turn("rotate(360deg)") } },
    loader: {
        "1": { ms: 560, frames: turn("rotate(90deg)") },
        "2": { ms: 560, frames: turn("rotate(-90deg)") },
    },
    plus: parts(2, { frames: turn("rotate(90deg)") }),
    // An X is the same shape a quarter turn on.
    close: parts(2, { frames: turn("rotate(90deg)") }),
    ban: { "2": { ms: 560, frames: turn("rotate(180deg)") } },
    link: { "1": { ms: 560, frames: turn("rotate(180deg)") } },
    // The four tiles change places a quarter turn round the centre.
    apps: parts(4, { ms: 560, frames: turn("rotate(90deg)") }),
    clock: { "2": { ms: 640, frames: turn("rotate(360deg)") } },
    // The meridians turn a full revolution: a ring seen edge-on is a line.
    world: {
        "2": {
            ms: 640,
            frames: at({ "50%": "scaleX(-1)", "100%": "scaleX(1)" }),
        },
    },
    search: parts(2, { frames: dip("translate(-1px, -1px)") }),
    lock: { "1": { frames: dip("translateY(-1.5px)") } },
    trash: {
        "1": {
            origin: "13.5px 4.6px",
            frames: dip("translateY(-1.2px) rotate(-14deg)"),
        },
    },
    puzzle: { "2": { frames: dip("translate(1.2px, -1.2px)") } },
    alert: { "1": { origin: "8px 13.35px", frames: dip("rotate(-8deg)") } },
    socket: { "2": { frames: dip("scale(0.5)") } },
    patreon: { "1": { frames: dip("scale(1.1)") } },
    // Out through the corner, back in from the opposite one.
    out: parts(2, {
        frames: {
            "40%": { transform: "translate(3px, -3px)", opacity: 0 },
            "41%": { transform: "translate(-3px, 3px)", opacity: 0 },
        },
    }),
    // The tick (pathLength 1) wipes out and draws itself again.
    check: {
        "2": {
            ms: 560,
            frames: {
                "0%": { strokeDasharray: 1, strokeDashoffset: 0 },
                "12%": { strokeDasharray: 1, strokeDashoffset: 1 },
                "100%": { strokeDasharray: 1, strokeDashoffset: 0 },
            },
        },
    },
    // The ribbon pulls long from its top edge and springs back level.
    ...Object.fromEntries(
        ["bookmark", "bookmark-filled", "bookmark-outline"].map(name => [
            name,
            { "1": { origin: "8px 2.5px", frames: dip("scaleY(1.12)") } },
        ]),
    ),
    // The faders slide right one after the next, a ripple down the stack.
    // (Sliding each toward the middle piled all three into one column.)
    sliders: Object.fromEntries(
        [2, 1.5, 2].map((shift, i) => [
            String(i * 2 + 2),
            { delay: i * 60, frames: dip(`translateX(${shift}px)`) },
        ]),
    ),
    // The panel folds toward its own edge and opens again.
    ...Object.fromEntries(
        (
            [
                ["panel-top", "8px 2.5px", "scaleY"],
                ["panel-bottom", "8px 13.5px", "scaleY"],
                ["panel-left", "2.5px 8px", "scaleX"],
                ["panel-right", "13.5px 8px", "scaleX"],
            ] as const
        ).map(([name, origin, scale]) => [
            name,
            { "2": { origin, frames: dip(`${scale}(0.4)`) } },
        ]),
    ),
    dots: Object.fromEntries(
        ["1", "2", "3"].map((part, i) => [
            part,
            { ms: 400, delay: i * 60, frames: dip("translateY(-2px)") },
        ]),
    ),
};

// A pointer only passing over a toolbar starts no acts: each waits this long
// under the pointer first, and leaving inside the wait cancels it unseen.
const INTENT_MS = 80;

/** The morphing parts' timelines, for Safari (see morph.ts). */
export const glyphMorphs: Record<string, Morph> = {};

for (const [name, glyphParts] of Object.entries(gestures)) {
    const glyph = `.${icon}[data-icon="${name}"]`;
    for (const [
        part,
        { frames, ms = 440, delay = 0, origin },
    ] of Object.entries(glyphParts)) {
        const motion = keyframes(frames);
        if (Object.values(frames).some(frame => frame.d))
            glyphMorphs[motion] = smil(frames, ms, EASE.travel);
        const act = {
            animation: `${motion} ${ms}ms ${EASE.travel} ${INTENT_MS + delay}ms`,
            ...(origin && { transformOrigin: origin }),
        };
        const path = `> g > path:nth-child(${part})`;
        // lib/acts.ts latches data-act on the glyph while its act runs, so the
        // act plays to its end after hover or focus has gone.
        globalStyle(
            `${CONTROL}:focus-visible ${glyph} ${path}, ${glyph}:is(:hover, [data-act]) ${path}`,
            { "@media": { "(prefers-reduced-motion: no-preference)": act } },
        );
        globalStyle(`${CONTROL}:not(:disabled):hover ${glyph} ${path}`, {
            "@media": { [PARENT_HOVER]: act },
        });
    }
}
