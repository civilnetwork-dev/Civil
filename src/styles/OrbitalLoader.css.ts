import { keyframes, style } from "@vanilla-extract/css";

import { alpha } from "./material.css";
import { vars } from "./theme.css";

const sweep = keyframes({
    from: { strokeDashoffset: 1 },
    to: { strokeDashoffset: 0 },
});

export const root = style({
    display: "inline-block",
    verticalAlign: "middle",
    overflow: "visible",
});

export const track = style({
    stroke: alpha(vars.color.snowmelt, 34),
    strokeWidth: 1.25,
});

export const comet = style({
    stroke: vars.color.cobalt,
    strokeWidth: 2,
    strokeLinecap: "square",
    strokeDasharray: "0.28 0.72",
    animation: `${sweep} 920ms cubic-bezier(0.42, 0, 0.14, 1) infinite`,
});

export const core = style({
    fill: vars.color.calcite,
});
