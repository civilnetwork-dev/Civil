/// <reference types="@mercuryworkshop/scramjet-controller" />
import {
    engineNames,
    PROXY_PREFIX,
    runtimeAssets,
    runtimeScripts,
} from "$config/shared/runtimeScripts";
import { decode, encode } from "$config/shared/xorCodec";
import type { ProxyTransport } from "@mercuryworkshop/proxy-transports";
import type { ScramjetConfig, ScramjetFlags } from "@mercuryworkshop/scramjet";

import { wispSocket, wispStreams } from "../../wisp/browser/client";
import { hostEngine, type WispHost } from "../../wisp/browser/host";
import { retireLegacyDatabase } from "./cookieMigration";
import { serveApi } from "./isolatedApi";

declare global {
    interface Window {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        scramjet: any;
        scramjetReady: Promise<void>;
        /** Why the engine failed to start. scramjetReady still resolves, so
         *  SearchBar reads this to show the failure instead of navigating. */
        scramjetError?: unknown;
    }
}

// misc/runtimeScripts.ts serves the bundles with their globals renamed, so
// the upstream names are never defined here.
const runtime = globalThis as unknown as Record<string, any>;
const { Controller } = runtime[engineNames.controller];

// bare-mux, which Civil ran before the transports moved to proxy-transports,
// published its worker path here, and Aristotle Student reads the key as a
// proxy marker, so drop whatever an earlier visit left behind.
try {
    localStorage.removeItem("bare-mux-path");
} catch {}

// The controller copies these into every proxied frame and worker as source
// text, which is why shared/xorCodec.ts keeps both functions self-contained.
const codec = { encode, decode };

const WISP_URL = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/wisp/`;

/**
 * Civil as an Isolated Web App (`bun run build:iwa`): no server, so the
 * Wisp engine runs here, on Direct Sockets (misc/wisp/browser), with the
 * server's options and its restricted domains, which the build bundled.
 * Bare needs the server.
 */
const ISOLATED = location.protocol === "isolated-app:";
let engine: Promise<WispHost> | undefined;

function localEngine(): Promise<WispHost> {
    engine ??= fetch("/_iwa/blocked.json")
        .then(r => r.json() as Promise<string[]>)
        .then(block_host =>
            hostEngine({
                worker: "/_wisp/worker.js",
                wasm: "/_wisp/wisp.wasm",
                options: { preset: "public", block_host },
            }),
        );
    return engine;
}

// Built transport instances, cached by key so each is created at most once and
// reused across frames. Enables per-frame transport switching at runtime (the
// scramjet controller stores transport per-frame on frame.controller.transport).
// Every transport module implements proxy-transports' ProxyTransport.
const transportCache = new Map<string, Promise<ProxyTransport>>();

function getTransport(key: string): Promise<ProxyTransport> {
    if (!transportCache.has(key)) {
        transportCache.set(
            key,
            buildTransport(key, WISP_URL).catch(error => {
                transportCache.delete(key);
                throw error;
            }),
        );
    }
    return transportCache.get(key)!;
}

async function buildTransport(
    key: string,
    wispUrl: string,
): Promise<ProxyTransport> {
    switch (key) {
        case "bare": {
            const { default: BareTransport } = await import(
                `${location.origin}${runtimeAssets.bare}/index.mjs`
            );
            const t = new BareTransport(new URL(`${location.origin}/bare/`));
            await t.init();
            return t;
        }
        case "libcurl": {
            const { default: LibcurlTransport } = await import(
                `${location.origin}${runtimeAssets.libcurl}/index.mjs`
            );
            // the URL only names each socket's target: wispSocket carries it to the engine
            const t = new LibcurlTransport(
                ISOLATED
                    ? {
                          wisp: "ws://wisp.invalid/",
                          transport: wispSocket((await localEngine()).connect),
                      }
                    : { wisp: wispUrl },
            );
            await t.init();
            return t;
        }
        default: {
            const { default: EpoxyTransport } = await import(
                `${location.origin}${runtimeAssets.epoxy}/index.mjs`
            );
            // "epoxy@2" speaks Wisp version 2. Civil's Wisp engine
            // (misc/wisp/native) answers in version 2 only when the socket asks
            // for a subprotocol, so the client names one; plain "epoxy" stays
            // the version 1 client.
            const v2 = key === "epoxy@2";
            // epoxy takes a function for its connection too: the engine's streams
            const host = ISOLATED && (await localEngine());
            const wisp = host
                ? () => wispStreams(host.connect, v2 ? { protocol: "wisp-v2" } : {})
                : wispUrl;
            const t = new EpoxyTransport(
                v2
                    ? { wisp, wisp_v2: true, wisp_ws_protocols: ["wisp-v2"] }
                    : { wisp },
            );
            await t.init();
            return t;
        }
    }
}

async function createTransport() {
    const stored = localStorage.getItem("transport") || "epoxy";
    // Same default as `wispVersion` in src/lib/settings.ts: version 2 unless
    // the user picked 1. A value older builds stored, like "auto", reads as 2.
    const wisp = localStorage.getItem("civil:wisp-version") || "2";
    const preferred = stored === "epoxy" && wisp !== "1" ? "epoxy@2" : stored;

    const tryOrder = [
        ...new Set([preferred, "epoxy", "libcurl", "bare"]),
    ].filter(key => !(ISOLATED && key === "bare"));

    let lastError: unknown;
    for (const key of tryOrder) {
        try {
            const t = await getTransport(key);
            // Seed cache already done by getTransport; return the winning one.
            return t;
        } catch (error) {
            lastError = error;
            console.warn(
                `[civil] transport "${key}" failed to init, trying next`,
                error,
            );
        }
    }
    throw lastError ?? new Error("No usable proxy transport");
}

/** Resolves on the next controllerchange, or after `timeoutMs` regardless. */
function controllerChange(timeoutMs: number): Promise<void> {
    return new Promise<void>(resolve => {
        const onChange = () => {
            navigator.serviceWorker.removeEventListener(
                "controllerchange",
                onChange,
            );
            resolve();
        };
        navigator.serviceWorker.addEventListener("controllerchange", onChange, {
            once: true,
        });
        setTimeout(resolve, timeoutMs);
    });
}

function createController(
    serviceworker: ServiceWorker,
    transport: Awaited<ReturnType<typeof createTransport>>,
) {
    const { defaultConfig } = runtime[engineNames.engine] as {
        defaultConfig: ScramjetConfig;
    };

    return new Controller({
        serviceworker,
        transport,
        config: {
            prefix: PROXY_PREFIX,
            scramjetPath: runtimeScripts.engine,
            injectPath: runtimeScripts.frame,
            wasmPath: runtimeScripts.wasm,
            virtualWasmPath: engineNames.wasmScript,
            codec,
        },
        scramjetConfig: {
            ...defaultConfig,
            // Rewritten page code calls these helpers by name, so every proxied
            // frame defines them on its window: `$scramjet$wrap` and the rest.
            // The engine takes the names from config, which lets them drop the
            // engine's name.
            globals: Object.fromEntries(
                Object.entries(defaultConfig.globals as Record<string, string>)
                    .map(([key, name]) => [key, name.replace("$scramjet", "$rt")]),
            ),
            maskedfiles: [engineNames.wasmScript],
            // Scramjet 3 dropped `scramitize`, `allowFailedIntercepts` and the
            // per-site flags: a context's flags are fixed now.
            flags: {
                ...defaultConfig.flags,
                rewriterLogs: false,
                cleanErrors: true,
                sourcemaps: true,
                syncxhr: true,
                allowInvalidJs: true,
            } satisfies ScramjetFlags,
        },
    });
}

async function initScramjet() {
    // Same check as registerSw in src/lib/swUtils.ts. Without it the first
    // read of navigator.serviceWorker throws a TypeError.
    if (!("serviceWorker" in navigator)) {
        throw new Error(
            "Service workers are not supported, so scramjet cannot start.",
        );
    }

    await retireLegacyDatabase();

    const [registration, transport] = await Promise.all([
        navigator.serviceWorker.ready,
        createTransport(),
    ]);

    if (!navigator.serviceWorker.controller) await controllerChange(5000);

    const serviceworker =
        navigator.serviceWorker.controller ?? registration.active!;

    const controller = createController(serviceworker, transport);

    await controller.wait();

    window.scramjet = Object.assign(controller, {
        encodeUrl: (s: string) => controller.prefix + codec.encode(s),
        decodeUrl: codec.decode,
    });

    // Expose lazy transport builder for per-frame runtime transport switching.
    (window as any).__civilGetTransport = getTransport;
}

// The server's API, which the app's service worker hands this window. On
// libcurl whatever the proxy uses: epoxy 2.1.20 stops reading its Wisp
// connection when several requests start together on a new client, and the
// API's start-up requests do just that. libcurl opens a connection a request.
if (ISOLATED) serveApi(() => getTransport("libcurl"));

window.scramjetReady = initScramjet().catch(error => {
    window.scramjetError = error;
    console.error("[civil] scramjet failed to start:", error);
});
