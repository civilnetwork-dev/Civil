import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("$config/service/filterDetect", () => ({ getFilters: vi.fn() }));

import { hasServiceWorker, registerSw } from "../src/lib/swUtils";

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/**
 * A browser can have no service worker (seen on iOS Safari). Setup reports
 * that and goes on: a throw here once left an unhandled TypeError on the new
 * tab page.
 */
describe("registerSw without a service worker", () => {
    it("reports it and resolves", async () => {
        vi.stubGlobal("navigator", {});
        const error = vi.spyOn(console, "error").mockImplementation(() => {});

        expect(hasServiceWorker()).toBe(false);
        await expect(registerSw()).resolves.toBeUndefined();
        expect(error).toHaveBeenCalledOnce();
    });
});
