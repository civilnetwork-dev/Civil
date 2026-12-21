import { Show } from "solid-js";

import * as s from "~/styles/schematic.css";

/**
 * A labelled alpine survey hairline: the label sits inline with a single-pass
 * SVG contour etch (`stroke-dashoffset` draw-on), framed by diamond fiducial
 * end-ticks when `caps` is set.
 */
export default function Rule(props: {
    label?: string;
    weight?: "hair" | "major";
    caps?: boolean;
    class?: string;
}) {
    return (
        <div class={[s.ruleRow, props.class]}>
            <Show when={props.label}>
                <span class={s.ruleLabel}>{props.label}</span>
            </Show>
            <Show when={props.caps}>
                <span class={s.ruleCap} aria-hidden="true" />
            </Show>
            <svg
                class={props.weight === "major" ? s.ruleLineMajor : s.ruleLine}
                viewBox="0 0 100 4"
                preserveAspectRatio="none"
                fill="none"
                aria-hidden="true"
            >
                <line
                    x1="0"
                    y1="2"
                    x2="100"
                    y2="2"
                    vector-effect="non-scaling-stroke"
                />
            </svg>
            <Show when={props.caps}>
                <span class={s.ruleCap} aria-hidden="true" />
            </Show>
        </div>
    );
}
