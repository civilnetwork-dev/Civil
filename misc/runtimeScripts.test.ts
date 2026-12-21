import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { scramjetPath } from "@mercuryworkshop/scramjet/path";
import { describe, expect, it } from "vitest";

import {
    engineNames,
    PROXY_PREFIX,
    runtimeAssets,
    runtimeScripts,
} from "./config/shared/runtimeScripts";
import { neutralizeEngineNames, runtimeScriptRoutes } from "./runtimeScripts";

// Default engineTokens from WebProxyDetectionService.js, iboss 1.0.170 and
// 1.0.200. The test below covers that URL signal only.
const IBOSS_ENGINE_TOKENS = [
    "ultraviolet",
    "uv.sw",
    "uv.bundle",
    "uv.config",
    "wisp",
    "scramjet",
    "baremux",
    "bare-mux",
    "corrosion",
    "rammerhead",
    "eclipse-proxy",
    "meteorproxy",
    "mercuryworkshop",
];

// Window properties iboss 1.0.200 probes with `name in window` in every frame,
// and the globals, IndexedDB names and attributes Aristotle Student and the
// proxied markup expose. See docs/research/filter-audit-2026-10-30-network.md.
const ENGINE_GLOBALS = [
    /\$scramjetController/,
    /\$scramjet(?![\w$])/,
    /__scramjet_controller/,
    /scramjet-injected/,
    /scramjet-attr/,
    /scramjet-frame-/,
    /x-scramjet-/,
    /\$scramjet\$rewrite-/,
    /\$scram(?:err|dbg|itize)/,
];

const SOURCES = [
    [runtimeScripts.engine, "scramjet.js"],
    [runtimeScripts.controller, "controller.api.js"],
    [runtimeScripts.frame, "controller.inject.js"],
    [runtimeScripts.router, "controller.sw.js"],
    [runtimeScripts.rewriter, "rewrite.worker.js"],
].map(([url, file]) => [url, resolve(scramjetPath, file)] as const);

// One of each kind of route: a renamed bundle, the WASM file, a transport file.
// `start` is build output (dist-config/), so a fresh checkout has none.
const REVALIDATED = [
    runtimeScripts.engine,
    runtimeScripts.wasm,
    `${runtimeAssets.epoxy}/index.mjs`,
];

async function served(url: string): Promise<string> {
    return (await runtimeScriptRoutes.request(url)).text();
}

describe("public runtime scripts", () => {
    it.each(SOURCES)(
        "serves %s with the engine names replaced and no redirect",
        async (url, source) => {
            const response = await runtimeScriptRoutes.request(url);
            expect(response.status).toBe(200);
            expect(response.headers.get("location")).toBeNull();
            expect(response.headers.get("content-type")).toContain(
                "javascript",
            );
            const body = await response.text();
            expect(body).toBe(
                neutralizeEngineNames(await readFile(source, "utf8")),
            );
            for (const name of ENGINE_GLOBALS) expect(body).not.toMatch(name);
        },
    );

    it("renames the page globals the controller and frames share", async () => {
        const [controller, frame] = await Promise.all(
            [runtimeScripts.controller, runtimeScripts.frame].map(url =>
                served(url),
            ),
        );
        // The controller injects `<global>.load(...)` into each frame, and the
        // frame bundle defines that same global.
        expect(controller).toContain(`${engineNames.controller}.load(`);
        expect(frame).toContain(`${engineNames.controller}=`);
        expect(controller).toMatch(
            new RegExp(`["\`]${engineNames.database}["\`]`),
        );
    });

    it("serves no RegExp modifier groups, which iOS 18 WebKit cannot parse", async () => {
        for (const [script] of SOURCES) {
            expect(await served(script)).not.toMatch(/\(\?-?[ims]+-?[ims]*:/);
        }
    });

    it("keeps the message keys the service worker reads", async () => {
        const engine = await served(runtimeScripts.engine);
        expect(engine).toContain("$scramjet$data");
        expect(engine).toContain("$scramjet$messagetype");
    });
});

describe("engine bytes after the rewrites", () => {
    it("takes back proxy URLs on the app's own scheme (isolated-app:)", async () => {
        // the unrewriteUrl patch matched: a Scramjet bump that moves it fails here
        const engine = await served(runtimeScripts.engine);
        expect(engine).toMatch(
            /\(e,`https:`\)\|\|[\w$]+\(e,t\.prefix\.href\)\)\{let ([\w$]+)=[\w$]+\(e\);if\(!\1\|\|\1\.protocol!=`http:`&&\1\.protocol!=`https:`&&\1\.protocol!=t\.prefix\.protocol\)return e;/,
        );
    });

    it("strips the renamed mirror prefix by its own length", async () => {
        // the build folds `"scramjet-attr-".length` into a literal: see engineNames
        const prefix = `${engineNames.attribute}-`;
        const engine = await served(runtimeScripts.engine);
        const cut = engine.match(
            new RegExp(
                `\`${prefix}\`\\)&&\\([\\w$]+\\[[\\w$]+\\([\\w$]+,(\\d+)\\)\\]`,
            ),
        );
        expect(cut?.[1]).toBe(String(prefix.length));
    });

    it("leaves the helper names for scramjetInit.ts to rename", async () => {
        // `$scramjet$rewrite` is the rewritefn helper and also starts the
        // service worker's cache name: a rename of one must miss the other
        const engine = await served(runtimeScripts.engine);
        const globals = engine.match(/globals:\{(wrapfn:[^}]*)\}/)?.[1] ?? "";
        const names = [...globals.matchAll(/(\w+):`([^`]*)`/g)];
        expect(names.length).toBeGreaterThan(10);
        for (const [, key, name] of names) {
            expect([key, name]).toEqual([
                key,
                expect.stringMatching(/^\$scramjet[$_][\w$]*$/),
            ]);
        }
    });
});

describe("runtime caching", () => {
    it.each(REVALIDATED)(
        "makes browsers revalidate %s, since no URL carries a version",
        async url => {
            const response = await runtimeScriptRoutes.request(url);
            expect(response.status).toBe(200);
            expect(response.headers.get("cache-control")).toBe("no-cache");
            const tag = response.headers.get("etag") ?? "";
            expect(tag).not.toBe("");
            const again = await runtimeScriptRoutes.request(url, {
                headers: { "if-none-match": tag },
            });
            expect(again.status).toBe(304);
        },
    );

    it("keeps every runtime URL under the revalidated prefix", () => {
        const urls = [
            ...Object.values(runtimeScripts),
            ...Object.values(runtimeAssets),
        ];
        for (const url of urls) expect(url).toMatch(/^\/_runtime\//);
        // builds before 2026-11-28 served these without validators, so
        // browsers may still hold old bytes under them: see runtimeScripts
        expect(urls).not.toContain("/_runtime/start.js");
        expect(urls).not.toContain("/_runtime/engine.wasm");
    });
});

describe("public runtime responses", () => {
    it("serves the WebAssembly module under its neutral URL", async () => {
        const response = await runtimeScriptRoutes.request(runtimeScripts.wasm);
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toContain("wasm");
        const bytes = new Uint8Array(await response.arrayBuffer());
        const source = await readFile(resolve(scramjetPath, "scramjet.wasm"));
        expect(bytes.byteLength).toBe(source.byteLength);
    });

    it("avoids iboss engine URL tokens and keeps missing scripts out of SSR", async () => {
        for (const url of Object.values(runtimeScripts)) {
            expect(IBOSS_ENGINE_TOKENS.some(token => url.includes(token))).toBe(
                false,
            );
        }
        for (const name of [PROXY_PREFIX, engineNames.wasmScript]) {
            expect(
                IBOSS_ENGINE_TOKENS.some(token => name.includes(token)),
            ).toBe(false);
        }
        const missing = await runtimeScriptRoutes.request(
            "/_runtime/missing.js",
        );
        expect(missing.status).toBe(404);
        const head = await runtimeScriptRoutes.request(runtimeScripts.engine, {
            method: "HEAD",
        });
        expect(head.status).toBe(200);
        expect(await head.text()).toBe("");
    });
});
