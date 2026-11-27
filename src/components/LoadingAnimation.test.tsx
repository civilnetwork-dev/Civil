import { renderSolid } from "$tests/helpers/renderSolid";
// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import LoadingAnimation from "./LoadingAnimation";

import * as s from "~/styles/LoadingAnimation.css";

describe("LoadingAnimation", () => {
    it("draws the mark and a stream of route nodes", () => {
        const { container, unmount } = renderSolid(() => <LoadingAnimation />);
        expect(
            container.querySelector(`.${s.loadingMarkBlock}`),
        ).not.toBeNull();
        expect(
            container.querySelector(`.${s.loadingMarkRoute}`),
        ).not.toBeNull();
        expect(container.querySelectorAll(`.${s.loadingMarkNode}`).length).toBe(
            3,
        );
        unmount();
    });

    /**
     * The whole idea rests on paint order. The route is drawn first, the
     * nodes over it, and the block last, so traffic reads as running along
     * the route, under nothing but past the filter's block. Move the route
     * above the rects and they vanish into it: still animated, still
     * on-palette, and meaningless.
     *
     * There is no clip path or mask holding this together, so nothing else would
     * catch the regression.
     */
    it("paints the traffic over the route and under the block", () => {
        const { container, unmount } = renderSolid(() => <LoadingAnimation />);
        const svg = container.querySelector(`.${s.loadingMark}`);
        const kids = [...(svg?.children ?? [])];

        const firstNode = kids.findIndex(el =>
            el.classList.contains(s.loadingMarkNode),
        );
        const lastNode = kids.findLastIndex(el =>
            el.classList.contains(s.loadingMarkNode),
        );
        const route = kids.findIndex(el =>
            el.classList.contains(s.loadingMarkRoute),
        );
        const block = kids.findIndex(el =>
            el.classList.contains(s.loadingMarkBlock),
        );

        expect(route).toBeGreaterThan(-1);
        expect(firstNode).toBeGreaterThan(route);
        expect(block).toBeGreaterThan(lastNode);
        unmount();
    });
});

describe("LoadingAnimation accessibility and timing", () => {
    it("hides the mark from assistive tech and announces status as text", () => {
        const { container, unmount } = renderSolid(() => <LoadingAnimation />);
        expect(
            container
                .querySelector(`.${s.loadingMark}`)
                ?.getAttribute("aria-hidden"),
        ).toBe("true");
        expect(container.textContent).toContain("Loading");
        unmount();
    });

    /**
     * Each node enters a third of a cycle after the one before it. Collapse the
     * stagger and three nodes sit on top of each other, which renders as one.
     */
    it("staggers the nodes across the cycle", () => {
        const { container, unmount } = renderSolid(() => <LoadingAnimation />);
        const delays = [
            ...container.querySelectorAll<HTMLElement>(`.${s.loadingMarkNode}`),
        ].map(el => el.style.animationDelay);

        expect(delays).toEqual(["0ms", "800ms", "1600ms"]);
        unmount();
    });
});
