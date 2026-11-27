/**
 * The service worker's front door: the pages it controls reach the engine
 * through it (client.ts viaServiceWorker). Chrome 158 has no Direct
 * Sockets in service workers, so a window of the app hosts the engine
 * (host.ts) and hands the service worker a port to it; a connection waits
 * here until one has. Where a service worker has sockets, the engine runs
 * in it instead.
 */
import { WispEngine, type EngineSource } from "./engine";
import {
    isFront,
    type FrontMessage,
    type PortControl,
    type WispMeta,
} from "./protocol";

/** How long a connection waits for a window to host the engine. */
const HOST_WAIT_MS = 10_000;

export interface FrontOptions {
    /** the engine module, run here only where the service worker has Direct Sockets */
    wasm?: EngineSource;
    /** the native engine's options, for that engine */
    options?: object;
}

function refuse(port: MessagePort): void {
    port.postMessage({ close: 1011 } satisfies PortControl);
    port.close();
}

export function serveWisp(
    scope: ServiceWorkerGlobalScope,
    { wasm, options }: FrontOptions = {},
): void {
    const own =
        wasm && "TCPSocket" in scope
            ? WispEngine.load(wasm, options)
            : undefined;
    let host: { port: MessagePort; client: string } | undefined;
    const waiting: [WispMeta, MessagePort][] = [];

    async function send(meta: WispMeta, port: MessagePort): Promise<void> {
        if (own)
            return own.then(
                e => e.accept(port, meta),
                () => refuse(port),
            );
        // a closed window takes its engine along
        if (host && !(await scope.clients.get(host.client))) host = undefined;
        if (host) {
            host.port.postMessage(
                { wisp: "connect", meta } satisfies FrontMessage,
                [port],
            );
            return;
        }
        waiting.push([meta, port]);
        if (waiting.length > 1) return;
        for (const c of await scope.clients.matchAll({ type: "window" }))
            c.postMessage({ wisp: "host?" } satisfies FrontMessage);
        setTimeout(() => {
            for (const [, p] of waiting.splice(0)) refuse(p);
        }, HOST_WAIT_MS);
    }

    scope.addEventListener("message", e => {
        const [d, port] = [e.data as unknown, e.ports[0]];
        if (!isFront(d) || !port) return;
        if (d.wisp === "connect") return e.waitUntil(send(d.meta, port));
        if (d.wisp !== "host" || !(e.source instanceof WindowClient)) return;
        host = { port, client: e.source.id };
        for (const [meta, p] of waiting.splice(0)) void send(meta, p);
    });
}
