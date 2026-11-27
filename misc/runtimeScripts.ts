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
const controllerDist = resolve(
    root,
    "node_modules/@mercuryworkshop/scramjet-controller/dist",
);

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
    // Debug and error hooks the engine leaves on every proxied window.
    [/\$scramerr/g, "$rtErr"],
    [/\$scramdbg/g, "$rtDbg"],
    [/\$scramitize/g, "$rtFlag"],
];

// The engine's CSS rewriter matches `url(` with the RegExp modifier group
// `(?i:url)`. iOS 18 WebKit has no modifier groups and rejects the whole
// engine bundle at parse time, so no tab on any iOS 18 browser can load a
// site. Character classes match the same text and add no capture group.
const syntaxRewrites: [pattern: RegExp, replacement: string][] = [
    [/\(\?i:url\)/g, "[uU][rR][lL]"],
    // unrewriteUrl takes back only http(s) proxy URLs. Civil as an Isolated
    // Web App (`bun run build:iwa`) lives at isolated-app://, so the engine
    // handed its own proxied URLs back undecoded, and the fetch handler
    // refused every request as same-origin. The prefix's scheme counts too;
    // on http(s) nothing changes. runtimeScripts.test.ts checks both still match.
    [
        /(\(0,(\w+)\.(\w+)\)\(e,"http:"\)\|\|\(0,\2\.\3\)\(e,"https:"\))(\)\)return""==e\|\|\w+\.error\("unrewriteurl: unexpected url")/g,
        "$1||(0,$2.$3)(e,t.prefix.href)$4",
    ],
    [
        /(let (\w+)=\w+\(e\);if\(!\2\|\|"http:"!=\2\.protocol&&"https:"!=\2\.protocol)(\)return e;if\(!\(0,\w+\.\w+\)\(\2\.href,t\.prefix\.href\)\))/g,
        "$1&&$2.protocol!=t.prefix.protocol$3",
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
    [runtimeScripts.controller]: resolve(controllerDist, "controller.api.js"),
    [runtimeScripts.frame]: resolve(controllerDist, "controller.inject.js"),
};

// iboss 1.0.170/1.0.200 flags a page when any script src contains an engine
// token. Serve the bytes directly: a redirect would expose the old URL.
export const runtimeScriptRoutes = new Hono();
for (const [url, path] of Object.entries(bundles)) {
    let body: Promise<string> | undefined;
    runtimeScriptRoutes.get(url, etag(), async c => {
        body ??= readFile(path, "utf8").then(neutralizeEngineNames);
        c.header("cache-control", "no-cache");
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
