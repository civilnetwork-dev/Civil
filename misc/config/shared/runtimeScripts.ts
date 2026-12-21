/**
 * Public script URLs must not advertise engine names to DOM classifiers.
 *
 * `start` and `wasm` were `/_runtime/start.js` and `/_runtime/engine.wasm`
 * until 2026-11-28. Those went out with Last-Modified alone, so browsers kept
 * heuristic copies, and after the Scramjet fork swap a returning browser ran
 * the new engine on the old WASM: `Import #0 "wbg": module is not an object or
 * function`, and no page loaded. Never reuse those two names; every /_runtime/
 * response revalidates now (misc/runtimeScripts.ts).
 */
export const runtimeScripts = {
    engine: "/_runtime/engine.js",
    controller: "/_runtime/controller.js",
    /** Civil's own boot bundle, dist-config/scramjet_init.js. */
    start: "/_runtime/init.js",
    frame: "/_runtime/frame.js",
    /** The controller's service worker half, which the app's worker imports. */
    router: "/_runtime/router.js",
    /** The controller's off-thread rewrite worker. */
    rewriter: "/_runtime/rewriter.js",
    /** The rewriters (JS, CSS, HTML), compiled from Zig. */
    wasm: "/_runtime/rewriter.wasm",
} as const;

/** Transport URLs also reach extension resource-timing collectors. */
export const runtimeAssets = {
    bare: "/_runtime/request",
    libcurl: "/_runtime/channel",
    epoxy: "/_runtime/socket",
} as const;

/**
 * Where proxied pages live. Every proxied frame's address starts with this
 * path, so an extension that reads frame navigations (webNavigation, a content
 * script's `location`) sees it on every page a student opens.
 */
export const PROXY_PREFIX = "/_p/";


/**
 * Names the engine bundles are served under (misc/runtimeScripts.ts rewrites
 * them). The engine defines these on the page and in every proxied frame, where
 * iboss (`name in window`) and Aristotle (`window.$scramjetController`) look
 * for the upstream names. `database` is the controller's cookie store: Aristotle
 * lists `indexedDB.databases()` and matches /scramjet/.
 *
 * `attribute` is exactly as long as `scramjet-attr`: the engine strips the
 * prefix off a mirror name with `"scramjet-attr-".length`, which the build
 * folds into the literal 14. Under the shorter `rt-attr` that cut the whole
 * name, so every innerHTML and outerHTML a page read showed the proxied URL
 * plus a nameless `="<original>"`, and code that re-parsed it got an attribute
 * named `="#"` (Wikipedia's fundraising banner threw on it).
 */
export const engineNames = {
    engine: "$rtEngine",
    controller: "$rtController",
    database: "rt-controller",
    legacyDatabase: "__scramjet_controller",
    injected: "rt-injected",
    attribute: "rt-attributes",
    frameName: "rt-frame-",
    header: "x-rt-",
    wasmScript: "engine.wasm.js",
} as const;
