import { describe, expect, it } from "vitest";

import { blend } from "./material.css";

describe("blend", () => {
    it("merges selector and media entries key by key instead of replacing them", () => {
        const out = blend(
            {
                color: "red",
                selectors: {
                    "&:hover": { color: "blue" },
                    "&::before": { content: '""' },
                },
                "@media": { "(hover: none)": { opacity: 1 } },
            },
            {
                padding: 0,
                selectors: { "&:hover": { background: "none" } },
            },
        );
        expect(out).toEqual({
            color: "red",
            padding: 0,
            selectors: {
                "&:hover": { color: "blue", background: "none" },
                "&::before": { content: '""' },
            },
            "@media": { "(hover: none)": { opacity: 1 } },
        });
    });
});
