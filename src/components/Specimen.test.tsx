import { renderSolid } from "$tests/helpers/renderSolid";
// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { IconClock } from "~/components/icons";

import Specimen from "./Specimen";

import * as s from "~/styles/Specimen.css";

describe("Specimen", () => {
    it("is decorative, carries its tint, and holds its glyph at half size", () => {
        const { container, unmount } = renderSolid(() => (
            <Specimen icon={IconClock} tint="juniper" size={48} />
        ));
        const tile = container.firstElementChild!;
        expect(tile.getAttribute("aria-hidden")).toBe("true");
        expect(tile.className).toContain(s.tint.juniper);
        const glyph = tile.querySelector('svg[data-icon="clock"]');
        expect(glyph?.getAttribute("width")).toBe("24");
        unmount();
    });

    it("defaults to a cobalt tile", () => {
        const { container, unmount } = renderSolid(() => (
            <Specimen icon={IconClock} />
        ));
        expect(container.firstElementChild!.className).toContain(s.tint.cobalt);
        unmount();
    });
});
