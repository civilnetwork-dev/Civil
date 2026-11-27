import { Hono } from "hono";
import { afterEach, expect, it, vi } from "vitest";

import type { AppEnv } from "../../http";
import { checkSecurlyFilter } from "./checker";
import { useSecurlyMiddleware } from "./middleware";

const unavailable = ["UNKNOWN_SCHOOL", "AVOID_OS", "unknown"] as const;
const invalidRequests = [
    "{}",
    "{",
    JSON.stringify({
        useremail: 42,
        host: "lesson.invalid",
        extensionId: "fixture",
    }),
    JSON.stringify({
        useremail: "student@school.invalid",
        host: " ",
        extensionId: "fixture",
    }),
];

afterEach(() => vi.unstubAllGlobals());

it.each(invalidRequests)(
    "rejects invalid checker request %s before lookup",
    async body => {
        const request = vi.fn();
        vi.stubGlobal("fetch", request);
        const app = new Hono<AppEnv>();
        useSecurlyMiddleware(app);

        const response = await app.request("/filterCheck/securly", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
        });

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
            error: "useremail, host and extensionId are required.",
        });
        expect(request).not.toHaveBeenCalled();
    },
);

it.each(unavailable)("stops broker lookup for cluster %s", async status => {
    const request = vi.fn().mockResolvedValueOnce(new Response(status));
    vi.stubGlobal("fetch", request);

    const result = await checkSecurlyFilter({
        useremail: "student@school.invalid",
        host: "lesson.invalid",
        extensionId: "ckecmkbnoanpgplccmnoikfmpcdladkc",
    });

    expect(result._unsafeUnwrap()).toEqual({
        status: "unknown",
        categories: [],
        detail: "Securly did not provide a filtering cluster.",
        matched: [],
    });
    expect(request).toHaveBeenCalledOnce();
});
