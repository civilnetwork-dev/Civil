import {
    createServer,
    type IncomingMessage,
    request,
    type Server,
} from "node:http";
import type { AddressInfo } from "node:net";

import { createBareServer } from "@tomphttp/bare-server-node";
import { afterEach, describe, expect, it } from "vitest";

const servers: Server[] = [];
afterEach(() => {
    for (const server of servers.splice(0)) server.close();
});

/** Serves on a free loopback port and returns the origin. */
async function listen(server: Server) {
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Asks the Bare server at `bare` for `url`, Bare v3. */
function bareGet(bare: string, url: string) {
    // node:http answers a request without a host 400
    const forwarded = JSON.stringify({ host: new URL(url).host });
    return new Promise<IncomingMessage>((resolve, reject) => {
        request(
            `${bare}/bare/v3/`,
            {
                headers: { "x-bare-url": url, "x-bare-headers": forwarded },
                // the reply carries the remote's headers inside its own
                maxHeaderSize: 1 << 20,
            },
            resolve,
        )
            .on("error", reject)
            .end();
    });
}

/**
 * patches/@tomphttp%2Fbare-server-node@2.0.6.patch: node:http, and Bun's copy
 * of it, fails a response whose headers pass 16 KB with "Parse Error: Header
 * overflow". YouTube's are about 20 KB, so it never loaded through Bare.
 */
describe("Bare server relaying a remote's response", () => {
    it("takes 20 KB of response headers", async () => {
        const remote = await listen(
            createServer((_req, res) => {
                res.setHeader("x-large", "a".repeat(20_000));
                res.end();
            }),
        );
        const bare = createBareServer("/bare/", { blockLocal: false });
        const origin = await listen(
            createServer((req, res) => {
                bare.routeRequest(req, res).catch(console.error);
            }),
        );

        try {
            const reply = await bareGet(origin, `${remote}/`);
            reply.resume();
            expect(reply.headers["x-bare-status"]).toBe("200");
        } finally {
            bare.close();
        }
    });
});
