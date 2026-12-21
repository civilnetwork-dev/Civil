import * as s from "~/styles/OrbitalLoader.css";

/**
 * Tilted -14deg orbital-comet loader echoing New Tab's globe orbit.
 * Animates only stroke-dashoffset; reduced motion stops cleanly at rest.
 */
export default function OrbitalLoader(props: {
    size?: number;
    class?: string;
}) {
    const px = () => props.size ?? 14;
    return (
        <svg
            aria-hidden="true"
            width={px()}
            height={px()}
            viewBox="0 0 16 16"
            fill="none"
            class={[s.root, props.class]}
        >
            <g transform="rotate(-14 8 8)">
                <ellipse cx="8" cy="8" rx="6.6" ry="3.2" class={s.track} />
                <ellipse
                    cx="8"
                    cy="8"
                    rx="6.6"
                    ry="3.2"
                    pathLength="1"
                    class={s.comet}
                />
            </g>
            <rect
                x="7"
                y="7"
                width="2"
                height="2"
                transform="rotate(45 8 8)"
                class={s.core}
            />
        </svg>
    );
}
