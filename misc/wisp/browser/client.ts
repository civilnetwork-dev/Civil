/**
 * A page's side: connections to the engine, in the shapes the proxy
 * transports take. epoxy takes a pair of streams of Wisp packets
 * (wispStreams); libcurl takes a WebSocket-like class for its TCP
 * connections, one wsproxy connection each (wispSocket).
 */
import {
    ACK_EVERY,
    type FrontMessage,
    type PortControl,
    type WispMeta,
} from "./protocol";

/** Opens a connection to the engine; its port. */
export type Connect = (meta?: WispMeta) => MessagePort;

/** A connection through the service worker that controls the page (sw.ts). */
export const viaServiceWorker: Connect = (meta = {}) => {
    const sw = navigator.serviceWorker?.controller;
    if (!sw) throw new Error("wisp: no service worker controls this page");
    const { port1, port2 } = new MessageChannel();
    sw.postMessage({ wisp: "connect", meta } satisfies FrontMessage, [port2]);
    return port1;
};

/** What the page took off the port, acknowledged every ACK_EVERY bytes. */
function acker(port: MessagePort): (bytes: number) => void {
    let taken = 0;
    return bytes => {
        taken += bytes;
        if (taken < ACK_EVERY) return;
        port.postMessage({ ack: taken } satisfies PortControl);
        taken = 0;
    };
}

export interface WispStreams {
    /** one Wisp packet per chunk */
    read: ReadableStream<ArrayBuffer>;
    write: WritableStream<Uint8Array>;
}

/**
 * A Wisp connection as epoxy's custom transport takes it (its `wisp`
 * option, as a function). `meta.protocol` set: Wisp version 2.
 */
export function wispStreams(
    connect: Connect,
    meta: WispMeta = {},
): WispStreams {
    const port = connect({ ...meta, path: "/" });
    const ack = acker(port);
    const queue: ArrayBuffer[] = [];
    let ended = false;
    let wake: (() => void) | undefined;
    const end = () => {
        if (ended) return;
        ended = true;
        port.postMessage({ close: 1000 } satisfies PortControl);
        port.close();
        wake?.();
    };
    // Chrome 158 has no close event on ports: a page that goes away says so
    globalThis.addEventListener?.("pagehide", end, { once: true });
    port.onmessage = e => {
        const d = e.data as ArrayBuffer | PortControl;
        if (d instanceof ArrayBuffer) queue.push(d);
        else if ("close" in d) {
            ended = true;
            port.close();
        }
        wake?.();
    };
    const read = new ReadableStream<ArrayBuffer>(
        {
            // pulled one packet at a time: the engine's window holds the rest back
            async pull(c) {
                // the port's messages fill the queue, or end it, meanwhile
                const idle = () => !queue.length && !ended;
                while (idle()) await new Promise<void>(r => (wake = r));
                wake = undefined;
                const b = queue.shift();
                if (!b) return c.close();
                ack(b.byteLength);
                c.enqueue(b);
            },
            cancel: end,
        },
        { highWaterMark: 0 },
    );
    const write = new WritableStream<Uint8Array>({
        write(chunk) {
            if (ended) throw new Error("wisp: the connection closed");
            const b = chunk.slice().buffer;
            port.postMessage(b, [b]);
        },
        close: end,
        abort: end,
    });
    return { read, write };
}

type Handler = ((this: WebSocket, e: Event) => void) | null;

/**
 * A WebSocket to `ws://…/host:port` as one wsproxy connection to that
 * target, the way libcurl's `transport` option takes one (wispSocket).
 */
export class WispSocket extends EventTarget {
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readonly protocol = "";
    readonly extensions = "";
    readyState = 0;
    binaryType: BinaryType = "arraybuffer";
    onopen: Handler = null;
    onmessage: Handler = null;
    onclose: Handler = null;
    onerror: Handler = null;
    readonly #port: MessagePort;
    readonly #ack: (bytes: number) => void;

    constructor(
        readonly url: string,
        connect: Connect,
    ) {
        super();
        // the path's last part names the target, as a wsproxy server reads it
        const target = new URL(url).pathname.split("/").pop() ?? "";
        this.#port = connect({ path: `/${target}` });
        this.#ack = acker(this.#port);
        globalThis.addEventListener?.("pagehide", () => this.close(1001), {
            once: true,
        });
        this.#port.onmessage = e =>
            this.#message(e.data as ArrayBuffer | PortControl);
        // the engine connects meanwhile; what is sent before then waits for the target
        queueMicrotask(() => this.#fire(new Event("open"), this.OPEN));
    }

    #message(d: ArrayBuffer | PortControl): void {
        if (!(d instanceof ArrayBuffer)) {
            if ("close" in d) this.#closed(d.close);
            return;
        }
        this.#ack(d.byteLength);
        this.#fire(new MessageEvent("message", { data: d }));
    }

    #fire(e: Event, state?: number): void {
        if (this.readyState === this.CLOSED && e.type !== "close") return;
        if (state !== undefined) this.readyState = state;
        const on = this[`on${e.type}` as "onopen"];
        on?.call(this as unknown as WebSocket, e);
        this.dispatchEvent(e);
    }

    send(data: ArrayBuffer | ArrayBufferView): void {
        if (this.readyState > this.OPEN) return;
        const b =
            data instanceof ArrayBuffer
                ? data.slice(0)
                : new Uint8Array(
                      data.buffer,
                      data.byteOffset,
                      data.byteLength,
                  ).slice().buffer;
        this.#port.postMessage(b, [b]);
    }

    close(code = 1000): void {
        if (this.readyState >= this.CLOSING) return;
        this.#port.postMessage({ close: code } satisfies PortControl);
        this.#closed(code);
    }

    #closed(code: number): void {
        if (this.readyState === this.CLOSED) return;
        this.#port.close();
        // a CloseEvent's fields, on an Event: Node has no CloseEvent before 23
        const e = Object.assign(new Event("close"), {
            code,
            reason: "",
            wasClean: true,
        });
        this.#fire(e, this.CLOSED);
    }
}

/** libcurl constructs its transport with the URL alone: this one carries `connect`. */
export function wispSocket(connect: Connect): new (url: string) => WispSocket {
    return class extends WispSocket {
        constructor(url: string) {
            super(url, connect);
        }
    };
}
