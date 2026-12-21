import { globalStyle, style, styleVariants } from "@vanilla-extract/css";

import {
    alpha,
    blend,
    CHIP,
    DATA,
    KEY_PRIMARY,
    KEY_SECONDARY,
    PANEL,
    RADIUS,
    ROW,
    SEAM,
    statusDot,
    SURFACE,
    cells,
    FLOW,
} from "./material.css";
import { ANNO } from "./schematic.css";
import { vars } from "./theme.css";

const STATUS_COLOR = {
    allowed: vars.color.juniper,
    blocked: vars.color.wine,
    warned: vars.color.calcite,
    unknown: vars.color.ash,
    error: vars.color.sandstone,
} as const;

const LEDGER_COLUMNS = "minmax(0, 1fr) auto 40px";

export const rescan = style(blend(KEY_SECONDARY, { gap: "6px" }));

export const network = style({
    display: "grid",
    gap: "10px",
    margin: "12px 0 28px",
});

export const specimenRow = style({
    ...cells("160px"),
    gap: "8px",
});

export const specimenChip = style(
    blend(CHIP, { ...DATA, cursor: "default", color: vars.color.firn }),
);

export const unsupported = style({
    display: "grid",
    gap: "4px",
});

export const choiceNote = style({ ...ANNO, margin: 0 });

// Vendor names run longer than the shared chips' 112px ("Lightspeed
// Filter" wrapped to two lines), so this row gets wider cells.
export const choices = style({ ...cells("136px"), marginBottom: 0 });

export const choice = style({ gap: "6px" });

export const choiceMark = style({ color: vars.color.cobalt });

/** Rate-limit notice: a full sandstone-edged panel, never a one-sided bar. */
export const rateLimit = style(
    blend(PANEL, {
        padding: "14px 16px",
        margin: "18px 0 0",
        maxWidth: "520px",
        borderColor: alpha(vars.color.sandstone, 55),
    }),
);

export const form = style({
    display: "grid",
    gap: "16px",
    maxWidth: "520px",
});

export const submit = style(
    blend(KEY_PRIMARY, {
        justifySelf: "start",
        marginTop: "4px",
        minHeight: "36px",
        padding: "0 20px",
    }),
);

export const resultsRule = style({ margin: "30px 0 12px" });

export const ledger = style(
    blend(PANEL, { marginTop: "6px", overflow: "hidden" }),
);

export const ledgerHead = style({
    ...ANNO,
    display: "grid",
    gridTemplateColumns: LEDGER_COLUMNS,
    gap: "10px",
    padding: "8px 12px",
    borderBottom: SEAM,
    color: vars.color.ash,
});

// A `selectors` key must target `&` itself, so the column rule is global.
globalStyle(`${ledgerHead} > :nth-child(3)`, { textAlign: "right" });

export const ledgerBody = style({
    listStyle: "none",
    margin: 0,
    padding: 0,
});

export const ledgerRow = style(
    blend(ROW, { display: "block", minHeight: 0, padding: 0 }),
);

export const rowGrid = style({
    display: "grid",
    gridTemplateColumns: LEDGER_COLUMNS,
    gap: "10px",
    alignItems: "center",
    minHeight: "40px",
    padding: "6px 12px",
});

export const rowVendor = style({
    ...FLOW,
    gap: "8px",
    fontSize: "13px",
    fontWeight: 500,
    color: vars.color.firn,
});

/** Verdict chip: tinted fill and border, a 6px dot and the word. */
export const rowVerdict = styleVariants(STATUS_COLOR, color => ({
    display: "inline-grid",
    gridAutoFlow: "column",
    alignItems: "center",
    gap: "6px",
    justifySelf: "end",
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

export const markIcon = styleVariants(STATUS_COLOR, color => ({ color }));

export const rowCat = style({ ...ANNO, ...DATA, textAlign: "right" });

export const rowDetail = style({
    display: "grid",
    gap: "6px",
    padding: "0 12px 12px",
});

export const catRow = style({ ...cells("120px"), gap: "6px" });

export const catChip = style({
    ...DATA,
    padding: "2px 8px",
    borderRadius: RADIUS.chip,
    border: SEAM,
    backgroundColor: SURFACE.inset,
    color: vars.color.firn,
});
