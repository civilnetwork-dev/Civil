import BareClient from "@mercuryworkshop/bare-transport";
import { describe, expect, it } from "vitest";

/**
 * patches/@mercuryworkshop%2Fbare-transport@1.0.0.patch: Scramjet's Bare
 * transport reads Bare replies through this method.
 * Upstream parsed every non-2xx body as JSON, so a reverse proxy's 502 page
 * surfaced as "SyntaxError: Unexpected end of JSON input" in session replays.
 */
const client = new BareClient(new URL("https://civil.example/bare/"));

// request() reads fetch from a copy the module took at import, so the reply
// goes straight to the (TypeScript-private) method it hands responses to.
const read = (response: Response) =>
    (
        client as unknown as {
            readBareResponse(response: Response): Promise<unknown>;
        }
    ).readBareResponse(response);

describe("bare-transport readBareResponse", () => {
    it.each([
        ["an empty 502", new Response(null, { status: 502 })],
        [
            "an HTML 502",
            new Response("<html>Bad Gateway</html>", { status: 502 }),
        ],
    ])("reports the status of %s", async (_name, response) => {
        await expect(read(response)).rejects.toMatchObject({
            status: 502,
            message: "Bare server answered HTTP 502",
        });
    });

    it("keeps the Bare server's own JSON error", async () => {
        const body = { code: "HOST_NOT_FOUND", id: "request", message: "no" };
        await expect(
            read(Response.json(body, { status: 500 })),
        ).rejects.toMatchObject({ status: 500, body });
    });

    it("passes a remote 304 through as the page's answer", async () => {
        await expect(
            read(new Response(null, { status: 304 })),
        ).resolves.toMatchObject({
            status: 304,
            statusText: "Not Modified",
            headers: [],
        });
    });
});
