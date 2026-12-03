// @vitest-environment happy-dom
import type { PostHog } from "posthog-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureChange, isKnownBenignException } from "./analytics";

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

const RECORDER_FILE =
    "https://civil.quartinal.me/_build/assets/posthog-recorder-x.js";
const APP_FILE = "https://civil.quartinal.me/_build/assets/BrowserChrome-x.js";
const TO_LOWER = "Cannot read properties of undefined (reading 'toLowerCase')";

const exception = (value: string, filename = APP_FILE) => ({
    $exception_values: [value],
    $exception_list: [
        { type: "Error", value, stacktrace: { frames: [{ filename }] } },
    ],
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

describe("isKnownBenignException", () => {
    it("drops the known epoxy and recorder boundary errors", () => {
        expect(
            isKnownBenignException(
                exception("closure invoked recursively or after being dropped"),
            ),
        ).toBe(true);
        expect(
            isKnownBenignException(
                exception(
                    "Blocked a frame from accessing a cross-origin frame.",
                ),
            ),
        ).toBe(true);
    });

    it("drops the toLowerCase TypeError only from the recorder", () => {
        expect(isKnownBenignException(exception(TO_LOWER, RECORDER_FILE))).toBe(
            true,
        );
        expect(isKnownBenignException(exception(TO_LOWER))).toBe(false);
    });

    it("keeps other exceptions and malformed properties", () => {
        expect(isKnownBenignException(exception("boom"))).toBe(false);
        expect(
            isKnownBenignException({
                $exception_values: "x",
                $exception_list: [null],
            }),
        ).toBe(false);
    });
});
