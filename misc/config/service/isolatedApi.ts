/**
 * Civil's server API in the Isolated Web App, which has no server: the
 * window that hosts the Wisp engine answers it (scramjet/isolatedApi.ts),
 * so this worker hands that window each request, as it hands it each Wisp
 * connection (misc/wisp/browser/sw.ts).
 */
import { PROXY_PREFIX } from "$config/shared/runtimeScripts";

import type {
    ApiMessage,
    ApiReply,
    ApiRequest,
} from "../scramjet/isolatedApi";

/** How long a request waits for a window to answer it. */
const HOST_WAIT_MS = 10_000;
// an extension download takes a while; a window that closed never answers
const REPLY_MS = 60_000;
const NULL_BODY = new Set([101, 204, 205, 304]);

/** The server's routes, and the suggestions its WebSocket answered. */
export const isApiPath = (path: string) =>
    path.startsWith("/api/") ||
    path.startsWith("/filterCheck/") ||
    path === "/suggestions";

let host: { port: MessagePort; client: string } | undefined;
const waiting: (() => void)[] = [];
let blocked: Promise<Set<string>> | undefined;

/** The restricted domains, as the build bundled them (`/_iwa/blocked.json`). */
export function bundledBlocked(): Promise<Set<string>> {
    blocked ??= fetch("/_iwa/blocked.json")
        .then(r => r.json() as Promise<string[]>)
        .then(list => new Set(list))
        .catch(err => {
            blocked = undefined;
            throw err;
        });
    return blocked;
}

export function serveApiHost(scope: ServiceWorkerGlobalScope): void {
    scope.addEventListener("message", e => {
        const d = e.data as ApiMessage | undefined;
        if (d?.civil !== "api" || !e.ports[0]) return;
        if (!(e.source instanceof WindowClient)) return;
        host = { port: e.ports[0], client: e.source.id };
        for (const go of waiting.splice(0)) go();
    });
}

/** Until a window answers the requests, or HOST_WAIT_MS passed. */
async function askWindows(scope: ServiceWorkerGlobalScope): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    waiting.push(resolve);
    for (const c of await scope.clients.matchAll({ type: "window" }))
        c.postMessage({ civil: "api?" } satisfies ApiMessage);
    const timer = setTimeout(resolve, HOST_WAIT_MS);
    await promise;
    clearTimeout(timer);
    const i = waiting.indexOf(resolve);
    if (i >= 0) waiting.splice(i, 1);
}

async function hostPort(
    scope: ServiceWorkerGlobalScope,
): Promise<MessagePort | undefined> {
    // a closed window takes its engine along
    if (host && !(await scope.clients.get(host.client))) host = undefined;
    if (!host) await askWindows(scope);
    return host?.port;
}

/** The answer to an API request from a page of the app. */
export async function apiResponse(
    scope: ServiceWorkerGlobalScope,
    event: FetchEvent,
): Promise<Response> {
    const { request } = event;
    // a proxied page, or its worker, gets nothing of the app's, its session least
    const client = event.clientId && (await scope.clients.get(event.clientId));
    if (client && new URL(client.url).pathname.startsWith(PROXY_PREFIX))
        return new Response(null, { status: 403 });
    // ClassLink's sign-in ends on the server's own origin, which the app is not
    if (new URL(request.url).pathname === "/api/authProviders")
        return Response.json(
            { classlink: false },
            { headers: { "cache-control": "no-store" } },
        );
    const port = await hostPort(scope);
    if (!port) return new Response(null, { status: 503 });
    const body = /^(GET|HEAD)$/.test(request.method)
        ? null
        : await request.arrayBuffer();
    const { port1, port2 } = new MessageChannel();
    const { promise, resolve } = Promise.withResolvers<ApiReply | null>();
    port1.onmessage = e => resolve(e.data as ApiReply);
    const timer = setTimeout(() => resolve(null), REPLY_MS);
    const req: ApiRequest = {
        url: request.url,
        method: request.method,
        headers: [...request.headers],
        body,
    };
    port.postMessage(req, body ? [port2, body] : [port2]);
    const r = await promise;
    clearTimeout(timer);
    port1.close();
    if (!r) return new Response(null, { status: 504 });
    return new Response(NULL_BODY.has(r.status) ? null : r.body, {
        status: r.status,
        headers: r.headers,
    });
}
