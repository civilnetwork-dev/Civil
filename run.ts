// First: loads and validates .env.schema into ENV and process.env, and stops
// startup listing every invalid variable, before any module reads one.
import "varlock/auto-load";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";

import { getRequestListener } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { start as startChii } from "chii";
import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";

import { usePosthogProxy } from "./misc/analytics/posthogProxy";
import {
    bannedDomainsLoaded,
    createDatabaseMiddleware,
    getBannedDomains,
    initBannedDomains,
    isUserBanned,
    matchBannedDomain,
    resolveSessionFromHeaders,
    resolveSessionFromRequest,
} from "./misc/database/index";
import {
    type AppEnv,
    requestIp,
    setFrontDoorClient,
    socketPeer,
} from "./misc/http";
import { isPrivateHost } from "./misc/net";
import { runtimeScriptRoutes } from "./misc/runtimeScripts";

const mwModulePrefix = "node_modules/@mercuryworkshop";
const { epoxyPath, libcurlPath, bareTransportPath } = {
    epoxyPath: resolve(
        import.meta.dirname,
        mwModulePrefix,
        "epoxy-transport/dist",
    ),
    libcurlPath: resolve(
        import.meta.dirname,
        mwModulePrefix,
        "libcurl-transport/dist",
    ),
    bareTransportPath: resolve(
        import.meta.dirname,
        mwModulePrefix,
        "bare-transport/dist",
    ),
};

import type { IncomingMessage as Request } from "node:http";
import type { AddressInfo, Socket } from "node:net";

import { createBareServer } from "@tomphttp/bare-server-node";
import { XMLParser } from "fast-xml-parser";
import { blue, yellow } from "picocolors";
import { ENV } from "varlock/env";
import { build } from "vite";
import { WebSocketServer } from "ws";
import xior from "xior";

import { useBlocksiMiddleware } from "./misc/filters/blocksi/middleware";
import { useFilterBlockerMiddleware } from "./misc/filters/filterBlockerMiddleware";
import { useFortiGuardMiddleware } from "./misc/filters/fortiguard/middleware";
import { useGoGuardianMiddleware } from "./misc/filters/goguardian/middleware";
import { useHaparaMiddleware } from "./misc/filters/hapara/middleware";
import { useIbossMiddleware } from "./misc/filters/iboss/middleware";
// import { useLanSchoolMiddleware } from "./misc/filters/lanschool/air/middleware";
import { useLightspeedMiddleware } from "./misc/filters/lightspeed/middleware";
import { useLinewizeMiddleware } from "./misc/filters/linewize/middleware";
import { useSecurlyMiddleware } from "./misc/filters/securly/middleware";
import { useSharedFilterMiddleware } from "./misc/filters/sharedMiddleware";
import { createGoGuardianKeysRouter } from "./misc/goguardianKeys/api";
import { createIbossGatewaysRouter } from "./misc/ibossGateways/api";
import { createSchoolDistrictsRouter } from "./misc/schoolDistricts/api";
import { setupSchoolDistricts } from "./misc/schoolDistricts/setup";
import { frontClient, handOff, wispMeta } from "./misc/wisp/handoff";
import { configure, listen, shutdown } from "./misc/wisp/native/index.js";

if (!existsSync(resolve(import.meta.dirname, "dist"))) {
    console.log(yellow("no build found, building..."));
    build();
}

const app = new Hono<AppEnv>();
const PORT = ENV.PORT;
// bare-server-node's default limiter allows an IP ten keep-alive requests a
// minute, then blocks it for a minute. It counts requests, not connections, so
// one page's assets trip it within seconds, and a school's NAT puts every
// student behind one address. Session replay showed Bare tabs dying on "Too
// many keep-alive connections from this IP address". The cap stays as a flood
// guard, far above what a full classroom sends.
const bare = createBareServer("/bare/", {
    connectionLimiter: {
        maxConnectionsPerIP: 20_000,
        windowDuration: 60,
        blockDuration: 10,
    },
});
const handleWithHono = getRequestListener(app.fetch);
const server = createServer((req, res) => {
    if (req.url?.startsWith("/chii/") || req.url === "/chii") return;
    // better-auth reads the client address from these headers, and a direct
    // connection carries neither.
    if (!req.headers["x-forwarded-for"] && !req.headers["x-real-ip"]) {
        req.headers["x-forwarded-for"] = socketPeer(req.socket) ?? "";
    }
    // The Bare server works on the raw Node streams, so it takes its requests
    // before Hono, where nothing can have read their bodies first.
    if (bare.shouldRoute(req)) {
        bare.routeRequest(req, res).catch(console.error);
        return;
    }
    void handleWithHono(req, res);
});
// node:http (and Bun's copy of it) closes an idle keep-alive socket 5 s after
// a response, while a reverse proxy keeps its upstream sockets idle for far
// longer (nginx 60 s, Traefik 90 s, Caddy 120 s). A request the proxy sends
// down a socket this server just closed comes back to the page as the proxy's
// own 502, which replays showed in bursts on /bare/v3/. Outlast them all;
// headersTimeout must stay above keepAliveTimeout.
server.keepAliveTimeout = 130_000;
server.headersTimeout = 131_000;
await startChii({
    server,
    basePath: "/chii/",
    domain: ENV.CHII_DOMAIN || `localhost:${PORT}`,
});

const wss = new WebSocketServer({ noServer: true });

/**
 * The Wisp engine's options (misc/wisp/native/src/config.rs), finalwisp's
 * names. The public preset blocks mail ports, caps streams per connection and
 * fails dead destinations fast; private and loopback targets stay refused by
 * default. The banned domains arrive later, so this runs twice.
 */
function configureWisp(): void {
    try {
        configure(
            JSON.stringify({
                preset: "public",
                block_host: getBannedDomains(),
            }),
        );
    } catch (err) {
        console.error("Wisp options rejected, keeping the last ones:", err);
    }
}
configureWisp();

const GOOGLE_URL =
    "https://clients1.google.com/complete/search?hl=en&output=toolbar&q=";

initBannedDomains()
    .then(configureWisp)
    .catch(err => console.error("Failed to load banned domains list:", err));

setupSchoolDistricts().catch(err =>
    console.error("Failed to setup school districts:", err),
);

// Register before compression and body parsing so capture payloads reach
// PostHog unparsed and the response is not re-encoded.
usePosthogProxy(app);

app.use(compress());
// Express's json() parser refused JSON bodies over 100 kB. Handlers now read
// their own bodies, so the same cap applies to every route registered below.
app.use(bodyLimit({ maxSize: 100 * 1024 }));
app.route("/", createDatabaseMiddleware());

useFilterBlockerMiddleware(app);
useSharedFilterMiddleware(app, "/filterCheck");
useSecurlyMiddleware(app);
useGoGuardianMiddleware(app);
useLinewizeMiddleware(app);
// useLanSchoolMiddleware(app);
useFortiGuardMiddleware(app);
useBlocksiMiddleware(app);
useHaparaMiddleware(app);
useLightspeedMiddleware(app);
useIbossMiddleware(app, { securityKey: ENV.IBOSS_SECURITY_KEY });

app.get("/api/ipLocation", async c => {
    const raw =
        c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
        c.req.header("x-real-ip") ||
        socketPeer(c.env.incoming.socket) ||
        "";
    const ip = raw.replace(/^::ffff:/, "");
    try {
        const geoip = await import("doc999tor-fast-geoip");
        const info = await geoip.default.lookup(ip);
        if (!info) return c.json({ error: "Location not found" }, 404);
        const [lat, lon] = info.ll as [number, number];
        return c.json({ lat, lon, city: info.city, country: info.country });
    } catch {
        return c.json({ error: "GeoIP lookup failed" }, 500);
    }
});

app.route("/api/schoolDistricts", createSchoolDistrictsRouter());
app.route("/api/goguardian", createGoGuardianKeysRouter());
app.route("/api/iboss", createIbossGatewaysRouter());

app.all("/health/*", c => c.json({ ok: true }));

app.get("/api/extProxy", async c => {
    const target = c.req.query("url");
    if (!target) return c.json({ error: "url required" }, 400);

    let current: URL;
    try {
        current = new URL(target);
    } catch {
        return c.json({ error: "invalid url" }, 400);
    }

    // Follow redirects by hand so the SSRF guard is re-applied to every hop:
    // a redirect can downgrade `https:` to `http:` and point at a private host
    // that the initial URL never named. `fetch` would follow it blind.
    const MAX_REDIRECTS = 5;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (current.protocol !== "https:") {
            return c.json({ error: "https only" }, 400);
        }
        if (isPrivateHost(current.hostname)) {
            return c.json({ error: "host not allowed" }, 403);
        }

        const response = await fetch(current, {
            redirect: "manual",
            headers: {
                "User-Agent": "Mozilla/5.0 (compatible; CivilProxy/1.0)",
            },
        }).catch(() => null);

        if (!response) {
            return c.json({ error: "fetch failed" }, 502);
        }

        const location = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && location) {
            try {
                current = new URL(location, current);
            } catch {
                return c.json({ error: "bad redirect" }, 502);
            }
            continue;
        }

        const headers = new Headers({ "Cache-Control": "no-store" });
        const contentType = response.headers.get("content-type");
        if (contentType) headers.set("Content-Type", contentType);
        return new Response(response.body, {
            status: response.status,
            headers,
        });
    }

    return c.json({ error: "too many redirects" }, 502);
});

app.get("/api/favicon", async c => {
    const url = c.req.query("url");
    const size = c.req.query("size") ?? "32";
    if (!url) return c.body(null, 400);
    try {
        const parsed = new URL(url);
        if (
            parsed.hostname === "localhost" ||
            parsed.hostname === "127.0.0.1" ||
            parsed.hostname.endsWith(".local")
        ) {
            return c.redirect("/favicon.ico", 301);
        }
    } catch {}
    try {
        const { data, status, headers } = await xior.get<ArrayBuffer>(
            "https://t2.gstatic.com/faviconV2",
            {
                params: {
                    client: "SOCIAL",
                    type: "FAVICON",
                    fallback_opts: ["TYPE", "SIZE", "URL"].join(","),
                    url,
                    size,
                },
                responseType: "arraybuffer",
                headers: {
                    "User-Agent": "Mozilla/5.0 (compatible; CivilProxy/1.0)",
                },
                validateStatus: () => true,
            },
        );
        if (status !== 200) return c.body(null, 404);
        c.header("Content-Type", headers.get("content-type") ?? "image/png");
        c.header("Cache-Control", "public, max-age=86400, immutable");
        return c.body(data);
    } catch {
        return c.body(null, 404);
    }
});

// The service worker asks once per host and keeps the answer, so only a
// loaded list may give one: before it has, every host would pass. The list
// loads once per start, so a verdict holds a day in any cache, shared caches
// too, as it is the same for every user.
app.all("/api/checkBanned/*", c => {
    // older service workers send the whole URL, newer ones only its host
    const host = c.req.query("host");
    const url = host ? `https://${host}/` : c.req.query("url");
    if (!url) return c.json({ banned: false });
    if (!bannedDomainsLoaded()) {
        c.header("Cache-Control", "no-store");
        return c.json({ banned: false }, 503);
    }
    c.header("Cache-Control", "public, max-age=86400");
    return c.json({ banned: matchBannedDomain(url) !== null });
});

// Only an administrator bans (the GraphQL `banUser` mutation). A restricted
// site is refused however often it is asked for, and never counts against
// anyone.
app.all("/api/banStatus/*", async c => {
    const user = (await resolveSessionFromHeaders(c.req.raw.headers))?.user;
    return c.json({
        banned: Boolean(user?.isBanned),
        banReason: user?.banReason ?? null,
        bannedAt: user?.bannedAt ?? null,
    });
});

/**
 * Serves the files under `root`, with `prefix` stripped from the request path,
 * the way sirv did. @hono/node-server's serveStatic resolves the full request
 * path against its root, and it serves dotfiles, which sirv never did outside
 * `.well-known`.
 */
function staticDir(root: string, prefix = ""): MiddlewareHandler<AppEnv> {
    const serve = serveStatic<AppEnv>({
        root,
        rewriteRequestPath: path => path.slice(prefix.length),
    });
    return (c, next) =>
        /\/\.(?!well-known\/)/.test(c.req.path) ? next() : serve(c, next);
}

app.route("/", runtimeScriptRoutes);

const servicePathMaps: Record<string, string> = {
    "/scramjet": scramjetPath,
    "/epoxy": epoxyPath,
    "/libcurl": libcurlPath,
    "/bareTransport": bareTransportPath,
};

Object.entries(servicePathMaps).forEach(([route, path]) => {
    app.use(`${route}/*`, staticDir(path, route));
});

// `vite build` emits the SSR environment's entry, @solidjs/vite-plugin's
// `virtual:solid-ssr-handler`, as dist/server/server.js; its default export is
// the Fetchable `{ fetch(request) }` that the catch-all route below hands each
// request to.
const { default: ssrHandler } = (await import("./dist/server/server.js")) as {
    default: { fetch(request: globalThis.Request): Promise<Response> };
};

app.use(staticDir(resolve(import.meta.dirname, "dist/client")));
app.use(staticDir(resolve(import.meta.dirname, "dist/client/_build")));
app.use(staticDir(resolve(import.meta.dirname, "dist-config")));

// A hashed chunk that no longer exists after a deploy must fail as a 404, not
// fall through to the SSR handler and come back as an HTML page. Session replay
// shows the alternative: `Uncaught SyntaxError: Unexpected token '<'` and
// `Unable to preload CSS` in every tab that was open across the deploy.
app.all("/_build/*", c => c.body(null, 404));

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
});

wss.on("connection", ws => {
    ws.on("message", async (message: Buffer) => {
        try {
            const { q } = JSON.parse(message.toString());
            const url = `${GOOGLE_URL}${encodeURIComponent(q)}`;

            const { data } = await xior.get(url, { responseType: "text" });
            const json = parser.parse(data);
            const raw = json.toplevel.CompleteSuggestion;
            const list = Array.isArray(raw) ? raw : [raw];
            const suggestions = list.map((s: any) => s.suggestion.data);

            ws.send(JSON.stringify({ q: message.toString(), suggestions }));
        } catch (err: any) {
            ws.send(JSON.stringify({ error: err.message }));
        }
    });
});

app.all("*", c => ssrHandler.fetch(c.req.raw));

/** Wisp at `/wisp/`, and wsproxy, finalwisp's legacy mode, at `/wisp/host:port`. */
function shouldRouteWisp(req: Request) {
    return /\/wisp\/[^/]*$/.test(req.url?.split("?")[0] ?? "");
}

async function upgradeWisp(req: Request, socket: Socket, head: Buffer) {
    const session = await resolveSessionFromRequest(req);
    const userId = (session?.user as { id?: string } | undefined)?.id ?? null;

    if (userId && (await isUserBanned(userId))) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
    }

    // Wisp refuses blocked hosts and does nothing else about them. It sees
    // every stream, and the blocklist names ad and CDN hosts that ordinary
    // sites load in the background (pubmatic.com, b-cdn.net,
    // scorecardresearch.com): when it struck for them, the ads on a game
    // page banned students for good within seconds. Nothing strikes now.
    handOff(socket, head, wispMeta(req, requestIp(req)));
}

server.on("upgrade", async (req: Request, socket: Socket, head: Buffer) => {
    try {
        if (bare.shouldRoute(req)) {
            bare.routeUpgrade(req, socket, head).catch(console.error);
        } else if (shouldRouteWisp(req)) {
            await upgradeWisp(req, socket, head);
        } else if (req.url?.endsWith("/suggestions")) {
            wss.handleUpgrade(req, socket, head, ws => {
                wss.emit("connection", ws, req);
            });
        } else if (!req.url?.startsWith("/chii/")) {
            // Chii answers its own upgrades from a listener of its own. Any
            // other upgrade used to get no reply, and with an `upgrade`
            // listener attached Node leaves the socket open until the client
            // gives up.
            socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        }
    } catch (err) {
        console.error("WebSocket upgrade error:", err);
        socket.destroy();
    }
});

// The Wisp engine takes the public port and relays every connection to this
// server on a private loopback port. A Wisp upgrade it then serves on the
// client's own socket (handOff), so no JavaScript copies Wisp traffic, under
// Node or Bun, on any OS. Before this, Bun piped every Wisp byte through JS.
setFrontDoorClient(frontClient);
server.listen(0, "127.0.0.1", () => {
    const { port } = server.address() as AddressInfo;
    listen(JSON.stringify({ port: PORT, forward: port }));
    console.log(blue(`server is running at http://localhost:${PORT}`));
});

// A deploy stops the container with SIGTERM and kills it 10 s later (the
// Docker default): open Wisp connections get 8 s to finish first.
process.once("SIGTERM", () => {
    server.close();
    void shutdown(8).finally(() => process.exit(0));
});
