import { Hono } from "hono";
import { expect, it, vi } from "vitest";

import type { AppEnv } from "../http";
import { useSharedFilterMiddleware } from "./sharedMiddleware";

vi.mock("./posthog", () => ({ captureEvent: vi.fn() }));

const unavailableCheckers = [
    "prismaBrowser",
    "dyknowCloud",
    "gopherBuddyPremium",
    "classlinkAnalyticsPlus",
    "classlinkOneClick",
];

it("charges quota only for registered checker POSTs", async () => {
    const app = new Hono<AppEnv>();
    useSharedFilterMiddleware(app, "/filterCheck");
    app.post("/filterCheck/supported", c => c.json({ status: "allowed" }));
    app.all("*", c => c.html("fallback"));

    const env = {
        incoming: { socket: { remoteAddress: "192.0.2.21" } },
    } as unknown as AppEnv["Bindings"];

    for (const key of unavailableCheckers) {
        const response = await app.request(
            `/filterCheck/${key}`,
            { method: "POST" },
            env,
        );
        expect(await response.text()).toBe("fallback");
        expect(response.headers.has("RateLimit-Remaining")).toBe(false);
    }

    for (const remaining of ["4", "3", "2", "1", "0"]) {
        const response = await app.request(
            "/filterCheck/supported",
            { method: "POST" },
            env,
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("RateLimit-Remaining")).toBe(remaining);
    }

    const limited = await app.request(
        "/filterCheck/supported",
        { method: "POST" },
        env,
    );
    expect(limited.status).toBe(429);
});
