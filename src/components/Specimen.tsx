import type { JSX } from "@solidjs/web";

import * as s from "~/styles/Specimen.css";

export type Glyph = (props: { size?: number; class?: string }) => JSX.Element;
export type Tint = keyof typeof s.tint;

/**
 * A specimen: one glyph on a flat tile tinted from its page's palette slot.
 *
 * Always decorative. Every place that shows one names the same thing in text
 * beside it, so the tile is hidden from assistive tech and a tint never has to
 * carry meaning on its own.
 */
export default function Specimen(props: {
    icon: Glyph;
    tint?: Tint;
    size?: number;
    idle?: boolean;
    class?: string;
}) {
    const size = () => props.size ?? 56;

    // Two spans: the outer one carries tint and size, the inner one is the
    // tile (see Specimen.css.ts).
    return (
        <span
            class={[s.mount, s.tint[props.tint ?? "cobalt"], props.class]}
            style={{ "--specimen-size": `${size()}px` }}
            aria-hidden="true"
        >
            <span class={[s.specimen, { [s.idle]: !!props.idle }]}>
                <props.icon size={Math.round(size() / 2)} class={s.glyph} />
            </span>
        </span>
    );
}
