// @vitest-environment happy-dom
import type {
    ProxyTransport,
    RawHeaders,
} from "@mercuryworkshop/proxy-transports";
import { beforeEach, describe, expect, it } from "vitest";

import { answer, type ApiReply, type ApiRequest } from "./isolatedApi";

type Upstream = { status?: number; headers?: RawHeaders; body?: string };
type Asked = { url: string; method: string; headers: RawHeaders };

/** A transport that answers with `respond`, and what it was asked. */
function upstream(respond: (url: URL) => Upstream) {
    const asked: Asked[] = [];
    const t = {
        async request(url: URL, method: string, _b: unknown, h: RawHeaders) {
            asked.push({ url: url.href, method, headers: h });
            const r = respond(url);
            const { status = 200, headers = [], body = "" } = r;
            return { status, statusText: "", headers, body };
        },
    } as unknown as ProxyTransport;
    return { t, asked };
}

const request = (path: string, init: Partial<ApiRequest> = {}) =>
    ({
        url: `isolated-app://app${path}`,
        method: "GET",
        headers: [],
        body: null,
        ...init,
    }) satisfies ApiRequest;

const text = (r: ApiReply) => new TextDecoder().decode(r.body ?? undefined);
const named = (h: RawHeaders, n: string) => h.find(([k]) => k === n)?.[1];

const SUGGESTIONS = `<?xml version="1.0"?><toplevel>
<CompleteSuggestion><suggestion data="wiki &amp; more"/></CompleteSuggestion>
<CompleteSuggestion><suggestion data="wikipedia"/></CompleteSuggestion>
</toplevel>`;

const SESSION =
    "__Secure-better-auth.session_token=abc.def; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800";

/** An extension store's redirects: to a CDN, to plain http, inside, round. */
const HOPS: Record<string, Upstream> = {
    "https://store.example/crx": {
        status: 302,
        headers: [["location", "https://cdn.example/x.crx"]],
    },
    "https://cdn.example/x.crx": { body: "crx" },
    "https://store.example/down": {
        status: 302,
        headers: [["location", "http://cdn.example/x.crx"]],
    },
    "https://store.example/inside": {
        status: 302,
        headers: [["location", "https://10.0.0.5/x.crx"]],
    },
    "https://store.example/loop": {
        status: 302,
        headers: [["location", "/loop"]],
    },
};

beforeEach(() => localStorage.clear());

describe("the app's API: what needs only the network", () => {
    it("answers a suggestions message as the server's WebSocket would", async () => {
        const { t, asked } = upstream(() => ({ body: SUGGESTIONS }));
        const message = JSON.stringify({ q: "wiki" });
        const body = new TextEncoder().encode(message).buffer;
        const r = await answer(t, request("/suggestions", { body }));
        expect(JSON.parse(text(r))).toEqual({
            q: message,
            suggestions: ["wiki & more", "wikipedia"],
        });
        expect(asked[0]!.url).toBe(
            "https://clients1.google.com/complete/search?hl=en&output=toolbar&q=wiki",
        );
    });

    it("fetches a favicon, or answers 404, or the app's own for a local site", async () => {
        const { t, asked } = upstream(url =>
            url.searchParams.get("url") === "https://example.com"
                ? { body: "png", headers: [["Content-Type", "image/png"]] }
                : { status: 404 },
        );
        const ok = await answer(
            t,
            request("/api/favicon?url=https%3A%2F%2Fexample.com&size=64"),
        );
        expect([ok.status, text(ok), named(ok.headers, "content-type")]).toEqual(
            [200, "png", "image/png"],
        );
        expect(new URL(asked[0]!.url).searchParams.get("size")).toBe("64");
        const missing = await answer(t, request("/api/favicon?url=https://x.y"));
        expect(missing.status).toBe(404);
        const local = await answer(t, request("/api/favicon?url=http://a.local/"));
        expect([local.status, named(local.headers, "location")]).toEqual([
            301,
            "/favicon.ico",
        ]);
    });

    it("downloads an extension through redirects, checking every hop", async () => {
        const { t } = upstream(url => HOPS[url.href] ?? { status: 404 });
        const ext = (u: string) =>
            answer(t, request(`/api/extProxy?url=${encodeURIComponent(u)}`));
        const r = await ext("https://store.example/crx");
        expect([r.status, text(r)]).toEqual([200, "crx"]);
        expect(named(r.headers, "cache-control")).toBe("no-store");
        expect((await ext("https://store.example/down")).status).toBe(400);
        expect((await ext("https://store.example/inside")).status).toBe(403);
        expect((await ext("https://store.example/loop")).status).toBe(502);
    });
});

describe("the app's API: what needs Civil's server", () => {
    it("forwards to the server, with the session it set", async () => {
        const { t, asked } = upstream(url =>
            url.pathname === "/api/auth/sign-in/anonymous"
                ? { headers: [["set-cookie", SESSION]], body: "{}" }
                : { body: '{"banned":false}' },
        );
        const signIn = await answer(
            t,
            request("/api/auth/sign-in/anonymous", { method: "POST" }),
        );
        expect(named(signIn.headers, "set-cookie")).toBeUndefined();
        // a new answer reads the jar the last one kept
        const r = await answer(t, request("/api/banStatus?x=1"));
        expect(text(r)).toBe('{"banned":false}');
        const second = asked[1]!;
        expect(second.url).toBe("https://civil.quartinal.me/api/banStatus?x=1");
        expect(named(second.headers, "cookie")).toBe(
            "__Secure-better-auth.session_token=abc.def",
        );
        expect(named(second.headers, "origin")).toBe(
            "https://civil.quartinal.me",
        );
    });

    it("drops a cookie the server expires, and keeps redirects in the app", async () => {
        const expire = "__Secure-better-auth.session_token=; Path=/; Max-Age=0";
        const { t, asked } = upstream(url =>
            url.pathname === "/api/auth/sign-out"
                ? {
                      status: 302,
                      headers: [
                          ["set-cookie", expire],
                          ["location", "https://civil.quartinal.me/settings"],
                      ],
                  }
                : { headers: [["set-cookie", SESSION]] },
        );
        await answer(t, request("/api/auth/sign-in/anonymous"));
        const out = await answer(t, request("/api/auth/sign-out"));
        expect(named(out.headers, "location")).toBe("/settings");
        await answer(t, request("/api/banStatus"));
        expect(named(asked[2]!.headers, "cookie")).toBeUndefined();
    });

    it("answers 502 when the transport fails", async () => {
        const t = {
            request: () => Promise.reject(new Error("refused")),
        } as unknown as ProxyTransport;
        expect((await answer(t, request("/api/banStatus"))).status).toBe(502);
    });
});
