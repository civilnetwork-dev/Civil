/**
 * `bun run build:iwa`: Civil as an Isolated Web App, one signed bundle at
 * dist/civil.swbn (misc/wisp/browser/vite.ts). No server goes along: the
 * Wisp engine runs in the app (misc/config/scramjet/scramjetInit.ts), and
 * what run.ts serves is packed here, rendered once at build time: the
 * pages, the engine bundles under their neutral names, the transports.
 * The restricted domains are fetched now, as run.ts fetches them at start.
 */
import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { Plugin } from "vite";

import { runtimeAssets, runtimeScripts } from "../config/shared/runtimeScripts";
import { getBannedDomains, initBannedDomains } from "../database/bannedDomains";
import { isolatedWebApp } from "../wisp/browser/vite";

const transports = "node_modules/@mercuryworkshop";

/** Every page: the route files, as the sitemap lists them. */
function pages(): string[] {
    return globSync("src/routes/*.tsx")
        .map(f => basename(f, ".tsx"))
        .filter(name => !name.startsWith("_"))
        .map(name => (name === "index" ? "/" : `/${name}`));
}

/** Chrome updates an installed app to a higher version: one step per commit. */
function version(): string {
    try {
        const n = execFileSync("git", ["rev-list", "--count", "HEAD"], {
            encoding: "utf8",
        });
        return `1.0.${n.trim()}`;
    } catch {
        return "1.0.0";
    }
}

/** What run.ts would answer, for the paths the bundle takes from it. */
async function serve(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/_iwa/blocked.json") {
        await initBannedDomains();
        return Response.json(getBannedDomains());
    }
    if (pathname.startsWith("/_runtime/")) {
        const { runtimeScriptRoutes } = await import("../runtimeScripts");
        return runtimeScriptRoutes.fetch(request);
    }
    const server = pathToFileURL(resolve("dist/server/server.js")).href;
    const { default: ssr } = (await import(server)) as {
        default: { fetch(request: Request): Promise<Response> };
    };
    return ssr.fetch(request);
}

export function civilIsolatedWebApp(): Plugin {
    return isolatedWebApp({
        manifest: {
            name: "Civil",
            short_name: "Civil",
            description:
                "A full browser, proxied, with its Wisp server built in.",
            version: version(),
            icons: [
                { src: "/_iwa/icon.png", sizes: "512x512", type: "image/png" },
            ],
        },
        dirs: [
            { dir: "dist/client" },
            { dir: "dist-config" },
            {
                dir: `${transports}/scramjet-controller/dist`,
                at: "/scramjetController",
            },
            {
                dir: `${transports}/epoxy-transport/dist`,
                at: runtimeAssets.epoxy,
            },
            {
                dir: `${transports}/libcurl-transport/dist`,
                at: runtimeAssets.libcurl,
            },
        ],
        routes: [
            ...pages(),
            ...Object.values(runtimeScripts),
            "/_iwa/blocked.json",
        ],
        serve,
        files: {
            "/_iwa/icon.png": readFileSync("docs/brand/bypass/bypass-tile.png"),
        },
        out: "dist/civil.swbn",
    });
}
