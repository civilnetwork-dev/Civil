/**
 * The engine's dedicated worker, which host.ts starts from a window of the
 * Isolated Web App: Direct Sockets is there, and the engine's work stays
 * off the page's thread. The first message is `start`. Connections come
 * as `connect` messages with their port, from host.ts or through a
 * `front` port (the service worker's).
 */
import { WispEngine } from "./engine";
import { isFront, type CallResult, type FrontMessage } from "./protocol";

// a dedicated worker's scope posts and receives as a Worker object does
const scope = globalThis as unknown as Worker;
let engine: Promise<WispEngine> | undefined;

async function handle(
    d: FrontMessage,
    ports: readonly MessagePort[],
): Promise<void> {
    if (d.wisp === "start") {
        engine = WispEngine.load(d.wasm, d.options);
        return;
    }
    const e = await engine;
    const port = ports[0];
    if (!e || !port) return;
    if (d.wisp === "connect") return e.accept(port, d.meta);
    if (d.wisp === "front") {
        port.onmessage = m => {
            if (isFront(m.data)) void handle(m.data, m.ports);
        };
        return;
    }
    if (d.wisp !== "call") return;
    try {
        const r: unknown = await (
            e[d.method] as (...args: unknown[]) => unknown
        ).apply(e, d.args);
        // a listener's close() cannot cross: shutdown closes it
        const ok =
            d.method === "listen"
                ? {
                      address: (r as { address: string }).address,
                      port: (r as { port: number }).port,
                  }
                : r;
        port.postMessage({ ok } satisfies CallResult);
    } catch (err) {
        port.postMessage({ error: String(err) } satisfies CallResult);
    }
}

scope.onmessage = m => {
    if (isFront(m.data)) void handle(m.data, m.ports);
};

/** The module aborts on a panic, which leaves the engine unusable: host.ts starts a new worker. */
function trap(err: unknown): void {
    if (!(err instanceof WebAssembly.RuntimeError)) return;
    scope.postMessage({ wisp: "trap" } satisfies FrontMessage);
    close();
}
addEventListener("error", e => trap(e.error));
addEventListener("unhandledrejection", e => trap(e.reason));
