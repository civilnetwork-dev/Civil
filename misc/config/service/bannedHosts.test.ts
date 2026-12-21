import { afterEach, describe, expect, it, vi } from "vitest";

import { hostBanned } from "./bannedHosts";

afterEach(() => {
    vi.unstubAllGlobals();
});

/** A fetch that answers each call with the next reply in turn. */
function serverReplies(...replies: (() => Response)[]) {
    const fetch = vi.fn(async (_url: string) => {
        const reply = replies.shift();
        if (!reply) throw new Error("asked more often than expected");
        return reply();
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
}

/** Answers that are no verdict, each with a host of its own. */
const NO_VERDICT: [string, () => Response][] = [
    ["status.example", () => Response.json({ banned: true }, { status: 503 })],
    ["malformed.example", () => Response.json({ banned: "true" })],
    [
        "offline.example",
        () => {
            throw new TypeError("Failed to fetch");
        },
    ],
];

/**
 * Every proxied request waits on this check. Before, each of a page's
 * requests to a new host asked the server until the first answer came back,
 * and every host was asked again 5 minutes later.
 */
describe("hostBanned", () => {
    it("asks once per host, however many requests wait", async () => {
        const fetch = serverReplies(() => Response.json({ banned: true }));

        const verdicts = await Promise.all(
            [1, 2, 3].map(() => hostBanned("shared.example")),
        );
        expect(verdicts).toEqual([true, true, true]);
        expect(await hostBanned("shared.example")).toBe(true);
        expect(fetch).toHaveBeenCalledOnce();
        expect(fetch.mock.calls[0][0]).toBe(
            "/api/checkBanned?host=shared.example",
        );
    });

    it.each(NO_VERDICT)("passes %s and asks again", async (host, first) => {
        const fetch = serverReplies(first, () =>
            Response.json({ banned: true }),
        );

        expect(await hostBanned(host)).toBe(false);
        expect(await hostBanned(host)).toBe(true);
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});
