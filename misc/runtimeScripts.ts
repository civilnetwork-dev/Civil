import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { serveStatic } from "@hono/node-server/serve-static";
import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { Hono } from "hono";
import { etag } from "hono/etag";

import {
    engineNames,
    runtimeAssets,
    runtimeScripts,
} from "./config/shared/runtimeScripts";

const root = resolve(import.meta.dirname, "..");

// The engine and controller bundles name themselves: `$scramjet` and
// `$scramjetController` on the window, a `__scramjet_controller` IndexedDB
// database, `scramjet-attr-*` attributes on proxied markup. Extension probes
// look for exactly those names (iboss 1.0.200 `name in window`, Aristotle
// Student `window.$scramjetController` and `indexedDB.databases()`), and the
// page, every proxied frame and the controller read each other's globals by
// name, so one rename has to reach all of them. `$scramjet$data` and the other
// `$scramjet$` message keys stay: the service worker and the extension shim
// read them.
const renames: [pattern: RegExp, name: string][] = [
    [/\$scramjetController/g, engineNames.controller],
    [/\$scramjet(?![\w$])/g, engineNames.engine],
    [/__scramjet_controller/g, engineNames.database],
    [/scramjet-injected/g, engineNames.injected],
    [/scramjet-attr/g, engineNames.attribute],
    // Scramjet 3 names every proxied frame `scramjet-frame-<16 chars>` (an
    // extension sees `iframe.name` in the real DOM) and prefixes the headers
    // it carries between the page and the fetch handler with `x-scramjet-`.
    // Each is written and read inside the engine bundle only.
    [/scramjet-frame-/g, engineNames.frameName],
    [/x-scramjet-/g, engineNames.header],
    // The service worker half caches rewritten subresources in Cache Storage,
    // whose names an extension lists with `caches.keys()` the way Aristotle
    // lists `indexedDB.databases()`. The `-` keeps `$scramjet$rewrite`, the
    // engine's `rewritefn` global, out of it: scramjetInit.ts renames that one.
    [/\$scramjet\$rewrite-/g, "rt-rewrite-"],
    // Debug and error hooks the engine leaves on every proxied window.
    [/\$scramerr/g, "$rtErr"],
    [/\$scramdbg/g, "$rtDbg"],
    [/\$scramitize/g, "$rtFlag"],
];

const syntaxRewrites: [pattern: RegExp, replacement: string][] = [
    // unrewriteUrl takes back only http(s) proxy URLs. Civil as an Isolated
    // Web App (`bun run build:iwa`) lives at isolated-app://, so the engine
    // handed its own proxied URLs back undecoded, and the fetch handler
    // refused every request as same-origin. The prefix's scheme counts too;
    // on http(s) nothing changes. runtimeScripts.test.ts checks it still matches.
    [
        /(\(([\w$]+)\(e,`http:`\)\|\|\2\(e,`https:`\))(\)\{let ([\w$]+)=[\w$]+\(e\);if\(!\4\|\|\4\.protocol!=`http:`&&\4\.protocol!=`https:`)(\)return e;if\(!\2\(\4\.href,t\.prefix\.href\)\))/g,
        "$1||$2(e,t.prefix.href)$3&&$4.protocol!=t.prefix.protocol$5",
    ],
];

export function neutralizeEngineNames(source: string): string {
    return [...renames, ...syntaxRewrites].reduce(
        (text, [pattern, name]) => text.replace(pattern, name),
        source,
    );
}

const bundles = {
    [runtimeScripts.engine]: resolve(scramjetPath, "scramjet.js"),
    [runtimeScripts.controller]: resolve(scramjetPath, "controller.api.js"),
    [runtimeScripts.frame]: resolve(scramjetPath, "controller.inject.js"),
    [runtimeScripts.router]: resolve(scramjetPath, "controller.sw.js"),
    [runtimeScripts.rewriter]: resolve(scramjetPath, "rewrite.worker.js"),
};

// iboss 1.0.170/1.0.200 flags a page when any script src contains an engine
// token. Serve the bytes directly: a redirect would expose the old URL.
export const runtimeScriptRoutes = new Hono();
// No URL here carries a version, so every response revalidates. With
// Last-Modified alone a browser reuses a copy for a tenth of its age, which
// paired an old WASM with a new engine (see config/shared/runtimeScripts.ts).
runtimeScriptRoutes.use("/_runtime/*", etag(), async (c, next) => {
    await next();
    c.header("cache-control", "no-cache");
});
for (const [url, path] of Object.entries(bundles)) {
    let body: Promise<string> | undefined;
    runtimeScriptRoutes.get(url, async c => {
        body ??= readFile(path, "utf8").then(neutralizeEngineNames);
        c.header("content-type", "text/javascript; charset=utf-8");
        return c.body(await body);
    });
}
runtimeScriptRoutes.get(
    runtimeScripts.start,
    serveStatic({ path: resolve(root, "dist-config/scramjet_init.js") }),
);
runtimeScriptRoutes.get(
    runtimeScripts.wasm,
    serveStatic({ path: resolve(scramjetPath, "scramjet.wasm") }),
);
const assetDirectories = {
    [runtimeAssets.bare]: resolve(
        root,
        "node_modules/@mercuryworkshop/bare-transport/dist",
    ),
    [runtimeAssets.libcurl]: resolve(
        root,
        "node_modules/@mercuryworkshop/libcurl-transport/dist",
    ),
    [runtimeAssets.epoxy]: resolve(
        root,
        "node_modules/@mercuryworkshop/epoxy-transport/dist",
    ),
};
// Lightspeed's helper reads script sources and resource timing entries. Serve
// transport modules and their relative assets directly under the same prefix.
for (const [prefix, directory] of Object.entries(assetDirectories)) {
    runtimeScriptRoutes.get(
        `${prefix}/*`,
        serveStatic({
            root: directory,
            rewriteRequestPath: path => path.slice(prefix.length),
        }),
    );
}

// A missing runtime file must stay a 404 instead of falling through to SSR.
runtimeScriptRoutes.all("/_runtime/*", c => c.notFound());
