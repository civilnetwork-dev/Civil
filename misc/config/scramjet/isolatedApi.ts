/**
 * Civil's server API in the Isolated Web App, which has no server. The
 * service worker hands this window each request (service/isolatedApi.ts),
 * and the window answers through the Wisp engine it hosts. Suggestions,
 * favicons and extension downloads need only the network, so they are
 * fetched here, as run.ts would fetch them; the other routes need Civil's
 * database, so they go to Civil's server, with the app's own cookies.
 */
import { PRODUCTION_HOST } from "$config/shared/productionHost";
import type {
    ProxyTransport,
    RawHeaders,
} from "@mercuryworkshop/proxy-transports";

import { isPrivateHost } from "../../net";

/** A request, as the service worker hands it over. */
export interface ApiRequest {
    url: string;
    method: string;
    headers: RawHeaders;
    body: ArrayBuffer | null;
}

/** The answer, which the service worker makes its response of. */
export interface ApiReply {
    status: number;
    headers: RawHeaders;
    body: ArrayBuffer | null;
}

export type ApiMessage =
    /** a window, to the service worker: a port that answers the requests */
    | { civil: "api" }
    /** the service worker, to the windows: which of you answers them? */
    | { civil: "api?" };

const SERVER = `https://${PRODUCTION_HOST}`;
// what run.ts fetches for the same routes, and how it names itself there
const SUGGEST_URL =
    "https://clients1.google.com/complete/search?hl=en&output=toolbar&q=";
const FAVICON_URL = "https://t2.gstatic.com/faviconV2";
const AGENT = "Mozilla/5.0 (compatible; CivilProxy/1.0)";
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 30_000;
/** The server's cookies: these requests leave by the engine, so the browser keeps none. */
const JAR_KEY = "civil:api-cookies";
// the transports decode what they fetch, and the cookies stay in the jar
const DROP = new Set([
    "set-cookie",
    "content-encoding",
    "content-length",
    "transfer-encoding",
]);

type Jar = Record<string, { value: string; expires?: number }>;
type Fetched = { status: number; headers: RawHeaders; body: ArrayBuffer };

const reply = (
    status: number,
    body: ArrayBuffer | null = null,
    headers: RawHeaders = [],
): ApiReply => ({ status, headers, body });

const json = (value: unknown, status = 200): ApiReply =>
    reply(status, new TextEncoder().encode(JSON.stringify(value)).buffer, [
        ["content-type", "application/json"],
    ]);

const header = (headers: RawHeaders, name: string) =>
    headers.find(([k]) => k.toLowerCase() === name)?.[1];

async function send(
    t: ProxyTransport,
    url: URL,
    method = "GET",
    headers: RawHeaders = [["user-agent", AGENT]],
    body: ArrayBuffer | null = null,
): Promise<Fetched> {
    const r = await t.request(
        url,
        method,
        body,
        headers,
        AbortSignal.timeout(TIMEOUT_MS),
    );
    const bytes = await new Response(r.body).arrayBuffer();
    return { status: r.status, headers: r.headers, body: bytes };
}

/** What the server's `/suggestions` WebSocket answers `message` with. */
async function suggestions(
    t: ProxyTransport,
    body: ArrayBuffer | null,
): Promise<ApiReply> {
    const message = new TextDecoder().decode(body ?? new ArrayBuffer(0));
    try {
        const { q } = JSON.parse(message) as { q: string };
        const r = await send(t, new URL(SUGGEST_URL + encodeURIComponent(q)));
        const xml = new DOMParser().parseFromString(
            new TextDecoder().decode(r.body),
            "text/xml",
        );
        const list = [...xml.querySelectorAll("suggestion")].map(
            s => s.getAttribute("data") ?? "",
        );
        return json({ q: message, suggestions: list });
    } catch (err) {
        return json({ error: (err as Error).message });
    }
}

async function favicon(t: ProxyTransport, url: URL): Promise<ApiReply> {
    const page = url.searchParams.get("url");
    if (!page) return reply(400);
    try {
        const { hostname } = new URL(page);
        if (
            hostname === "localhost" ||
            hostname === "127.0.0.1" ||
            hostname.endsWith(".local")
        )
            return reply(301, null, [["location", "/favicon.ico"]]);
    } catch {}
    const source = new URL(FAVICON_URL);
    source.search = new URLSearchParams({
        client: "SOCIAL",
        type: "FAVICON",
        fallback_opts: "TYPE,SIZE,URL",
        url: page,
        size: url.searchParams.get("size") ?? "32",
    }).toString();
    const r = await send(t, source).catch(() => null);
    if (r?.status !== 200) return reply(404);
    return reply(200, r.body, [
        ["content-type", header(r.headers, "content-type") ?? "image/png"],
        ["cache-control", "public, max-age=86400, immutable"],
    ]);
}

/** run.ts's `/api/extProxy`: each hop checked, since a redirect can name a private host. */
async function extProxy(t: ProxyTransport, url: URL): Promise<ApiReply> {
    const target = url.searchParams.get("url");
    if (!target) return json({ error: "url required" }, 400);
    let current: URL;
    try {
        current = new URL(target);
    } catch {
        return json({ error: "invalid url" }, 400);
    }
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (current.protocol !== "https:")
            return json({ error: "https only" }, 400);
        // the engine refuses private addresses as well, once it has resolved the name
        if (isPrivateHost(current.hostname))
            return json({ error: "host not allowed" }, 403);
        const r = await send(t, current).catch(() => null);
        if (!r) return json({ error: "fetch failed" }, 502);
        const location = header(r.headers, "location");
        if (r.status >= 300 && r.status < 400 && location) {
            try {
                current = new URL(location, current);
            } catch {
                return json({ error: "bad redirect" }, 502);
            }
            continue;
        }
        const type = header(r.headers, "content-type");
        return reply(r.status, r.body, [
            ["cache-control", "no-store"],
            ...(type ? [["content-type", type] as [string, string]] : []),
        ]);
    }
    return json({ error: "too many redirects" }, 502);
}

function readJar(): Jar {
    try {
        return JSON.parse(localStorage.getItem(JAR_KEY) ?? "{}") as Jar;
    } catch {
        return {};
    }
}

function cookieHeader(jar: Jar): string {
    const now = Date.now();
    return Object.entries(jar)
        .filter(([, c]) => !c.expires || c.expires > now)
        .map(([name, c]) => `${name}=${c.value}`)
        .join("; ");
}

/**
 * `headers`' cookies, kept in `jar`. shortcut: every cookie goes with every
 * request, whatever its Path or Domain; Civil's server sets them for `/`.
 */
function keepCookies(jar: Jar, headers: RawHeaders): void {
    let changed = false;
    for (const [name, value] of headers) {
        if (name.toLowerCase() !== "set-cookie") continue;
        const [pair = "", ...attributes] = value.split(";");
        const at = pair.indexOf("=");
        if (at < 1) continue;
        let expires: number | undefined;
        for (const a of attributes) {
            const [k = "", v = ""] = a.split(/=(.*)/s).map(s => s.trim());
            // Max-Age wins over Expires (RFC 6265 5.3)
            if (/^max-age$/i.test(k) && /^-?\d+$/.test(v))
                expires = Date.now() + Number(v) * 1000;
            else if (/^expires$/i.test(k) && expires === undefined)
                // an unreadable date is no date (RFC 6265 5.2.1)
                expires = Date.parse(v) || undefined;
        }
        const key = pair.slice(0, at).trim();
        if (expires !== undefined && !(expires > Date.now())) delete jar[key];
        else jar[key] = { value: pair.slice(at + 1).trim(), expires };
        changed = true;
    }
    if (!changed) return;
    try {
        localStorage.setItem(JAR_KEY, JSON.stringify(jar));
    } catch {}
}

/** A route that needs Civil's database, from Civil's server. */
async function forward(
    t: ProxyTransport,
    req: ApiRequest,
    jar: Jar,
): Promise<ApiReply> {
    const { pathname, search } = new URL(req.url);
    const cookie = cookieHeader(jar);
    const headers: RawHeaders = [
        ...req.headers.filter(([k]) => !/^(cookie|origin|user-agent)$/i.test(k)),
        // the server's own pages are the origin its cookies are for
        ["origin", SERVER],
        ["user-agent", navigator.userAgent],
        ...(cookie ? [["cookie", cookie] as [string, string]] : []),
    ];
    const r = await send(
        t,
        new URL(pathname + search, SERVER),
        req.method,
        headers,
        req.body,
    );
    keepCookies(jar, r.headers);
    return reply(
        r.status,
        r.body,
        r.headers
            .filter(([k]) => !DROP.has(k.toLowerCase()))
            .map(([k, v]) =>
                // a redirect within the server stays in the app
                k.toLowerCase() === "location" && v.startsWith(`${SERVER}/`)
                    ? [k, v.slice(SERVER.length)]
                    : [k, v],
            ),
    );
}

/** The answer to `req`, fetched with `t`. */
export async function answer(
    t: ProxyTransport,
    req: ApiRequest,
    jar: Jar = readJar(),
): Promise<ApiReply> {
    const url = new URL(req.url);
    try {
        if (url.pathname === "/suggestions") return await suggestions(t, req.body);
        if (url.pathname === "/api/favicon") return await favicon(t, url);
        if (url.pathname === "/api/extProxy") return await extProxy(t, url);
        return await forward(t, req, jar);
    } catch (err) {
        console.warn(`[civil] ${url.pathname}:`, err);
        return reply(502);
    }
}

/**
 * Answer the service worker's API requests from this window, with the
 * transport `transport` gives, for as long as the window is open.
 */
export function serveApi(transport: () => Promise<ProxyTransport>): void {
    const sw = navigator.serviceWorker;
    const jar = readJar();
    // every registration's port keeps answering: the worker may have handed
    // an older one a request before the newer one reached it
    const register = () => {
        const active = sw.controller;
        if (!active) return;
        const channel = new MessageChannel();
        channel.port1.onmessage = async e => {
            const [back] = e.ports;
            const r = await transport().then(
                t => answer(t, e.data as ApiRequest, jar),
                () => reply(502),
            );
            back?.postMessage(r, r.body ? [r.body] : []);
        };
        active.postMessage({ civil: "api" } satisfies ApiMessage, [
            channel.port2,
        ]);
    };
    sw.addEventListener("message", e => {
        if ((e.data as ApiMessage | undefined)?.civil === "api?") register();
    });
    sw.addEventListener("controllerchange", register);
    register();
}
