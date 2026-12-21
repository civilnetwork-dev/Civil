import { describe, expect, it, vi } from "vitest";

/** A signed LEB128, how wasm encodes an i64.const's operand. */
function sleb128(value: bigint) {
    const bytes: number[] = [];
    for (;;) {
        const byte = Number(value & 0x7fn);
        value >>= 7n;
        const done =
            (value === 0n && !(byte & 0x40)) || (value === -1n && byte & 0x40);
        if (done) return [...bytes, byte];
        bytes.push(byte | 0x80);
    }
}

/** How often `needle` appears in `haystack`. */
function occurrences(haystack: Uint8Array, needle: number[]) {
    let count = 0;
    for (
        let at = haystack.indexOf(needle[0]!);
        at !== -1;
        at = haystack.indexOf(needle[0]!, at + 1)
    ) {
        if (needle.every((byte, i) => haystack[at + i] === byte)) count++;
    }
    return count;
}

/**
 * hyper's h2 Config::default() writes initial_max_send_streams (100) and
 * max_header_list_size with one i64.const, stored at offset 328.
 */
const h2Defaults = (headerListSize: bigint) => [
    0x42,
    ...sleb128((headerListSize << 32n) | 100n),
    0x37,
    0x03,
    0xc8,
    0x02,
];

/**
 * patches/@mercuryworkshop%2Fepoxy-transport@3.0.2.patch: hyper's HTTP/2
 * client resets a stream whose response headers pass its 16 KB default, so
 * YouTube (about 20 KB) failed through epoxy with "Reset(StreamId(1),
 * PROTOCOL_ERROR, Library)". The patch raises that compiled default in the
 * module epoxy instantiates; a new epoxy-tls build moves it, and this fails
 * until the patch finds it again. A real HTTP/2 site needs a certificate
 * epoxy trusts, so proxy-e2e covers loading one.
 *
 * Its own file: epoxy instantiates its module once per import, and Node, not
 * vitest, caches that import.
 */
describe("epoxy transport's HTTP/2 response header limit", () => {
    it("is raised in the module epoxy instantiates", async () => {
        const instantiate = vi.spyOn(WebAssembly, "instantiate");
        const { default: EpoxyTransport } =
            await import("@mercuryworkshop/epoxy-transport");
        await new EpoxyTransport({ wisp: "ws://127.0.0.1:1/" }).init();
        const [wasm] = instantiate.mock.calls[0]!;
        instantiate.mockRestore();

        expect(wasm).toBeInstanceOf(Uint8Array);
        const bytes = wasm as unknown as Uint8Array;
        expect(occurrences(bytes, h2Defaults(16384n))).toBe(0);
        expect(occurrences(bytes, h2Defaults(65535n))).toBe(1);
    });
});
