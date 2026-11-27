// @vitest-environment happy-dom
import type { PostHog } from "posthog-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureChange } from "./analytics";

const capture = vi.fn();
let optedOut = false;

const setURL = (url: string) =>
    (
        window as unknown as { happyDOM: { setURL(url: string): void } }
    ).happyDOM.setURL(url);

beforeEach(() => {
    setURL("https://civil.quartinal.me/");
    window.posthog = {
        capture,
        has_opted_out_capturing: () => optedOut,
    } as unknown as PostHog;
});

afterEach(() => {
    capture.mockClear();
    optedOut = false;
    localStorage.clear();
    delete window.posthog;
});

const send = (value: string) =>
    captureChange("filters_detected", "test:reported", value, { value });

describe("captureChange", () => {
    it("sends a value once, then again only when it changes", () => {
        send("a");
        send("a");
        send("b");
        expect(capture.mock.calls).toEqual([
            ["filters_detected", { value: "a" }],
            ["filters_detected", { value: "b" }],
        ]);
    });

    it("leaves a value unreported when nothing could send it", () => {
        optedOut = true;
        send("a");
        setURL("http://localhost:5173/");
        optedOut = false;
        send("a");
        expect(capture).not.toHaveBeenCalled();

        setURL("https://civil.quartinal.me/");
        send("a");
        expect(capture).toHaveBeenCalledOnce();
    });
});
