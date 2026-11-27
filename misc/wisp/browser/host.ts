/**
 * The engine, hosted from a window of the Isolated Web App. Direct Sockets
 * works in windows and dedicated workers only, so a module worker
 * (worker.ts) runs the engine, and the service worker gets a port to it
 * (sw.ts serveWisp), so every page it controls reaches the engine too.
 */
import type { Connect } from "./client";
import type { HostConfig, ListenOptions } from "./engine";
import type { CallResult, EngineCall, FrontMessage } from "./protocol";

export interface HostOptions {
    /** the engine's worker: worker.ts built as a module */
    worker: string | URL;
    /** the engine module: src/lib.rs built (wisp.wasm) */
    wasm: string | URL;
    /** the native engine's options (WispEngine.configure) */
    options?: object;
}

export interface WispHost {
    /** a connection, with what its WebSocket upgrade would have asked for */
    connect: Connect;
    configure(options: object): Promise<HostConfig>;
    /** the counters as Prometheus text */
    metrics(): Promise<string>;
    /** serve Wisp on a TCP port as well, as the native engine's listen() */
    listen(options?: ListenOptions): Promise<{ address: string; port: number }>;
    shutdown(ms?: number): Promise<void>;
}

/** A WispEngine method, run in the worker; its answer. */
function request<T>(
    w: Worker,
    method: EngineCall,
    args: unknown[],
): Promise<T> {
    const { port1, port2 } = new MessageChannel();
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    port1.onmessage = e => {
        const r = e.data as CallResult;
        port1.close();
        if ("ok" in r) resolve(r.ok as T);
        else reject(new Error(r.error));
    };
    w.postMessage({ wisp: "call", method, args } satisfies FrontMessage, [
        port2,
    ]);
    return promise;
}

/** The service worker's way in: a port of its own to the engine. */
function front(w: Worker): void {
    const active = navigator.serviceWorker?.controller;
    if (!active) return;
    const { port1, port2 } = new MessageChannel();
    w.postMessage({ wisp: "front" } satisfies FrontMessage, [port1]);
    active.postMessage({ wisp: "host" } satisfies FrontMessage, [port2]);
}

export function hostEngine({
    worker,
    wasm,
    options = {},
}: HostOptions): WispHost {
    const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    const wasmUrl = new URL(wasm, location.href).href;
    let current = start();

    function start(): Worker {
        const w = new Worker(worker, { type: "module", name: "wisp" });
        w.postMessage({
            wisp: "start",
            wasm: wasmUrl,
            options,
        } satisfies FrontMessage);
        w.onmessage = e => {
            if ((e.data as FrontMessage | undefined)?.wisp !== "trap") return;
            // the engine is unusable after a trap; its connections went with it
            console.error("[wisp] the engine trapped, starting it again");
            w.terminate();
            current = start();
            front(current);
        };
        return w;
    }

    sw?.addEventListener("message", e => {
        if ((e.data as FrontMessage | undefined)?.wisp === "host?")
            front(current);
    });
    sw?.addEventListener("controllerchange", () => front(current));
    front(current);
    const call = <T>(method: EngineCall, ...args: unknown[]) =>
        request<T>(current, method, args);

    return {
        connect(meta = {}) {
            const { port1, port2 } = new MessageChannel();
            current.postMessage(
                { wisp: "connect", meta } satisfies FrontMessage,
                [port2],
            );
            return port1;
        },
        configure(o) {
            // an engine started after a trap gets them too
            options = o;
            return call("configure", o);
        },
        metrics: () => call("metrics"),
        listen: o => call("listen", o),
        shutdown: ms => call("shutdown", ms),
    };
}
