/**
 * What the SDK's parts say to each other over MessagePorts: the client
 * (client.ts), the window that hosts the engine (host.ts), the service
 * worker's front door (sw.ts), the engine's worker (worker.ts) and the
 * engine (engine.ts).
 *
 * A Wisp connection is one MessagePort. Its ArrayBuffers are what a
 * WebSocket's binary messages would be: one Wisp packet each, or wsproxy
 * bytes. Its objects are `PortControl`.
 */

/** What a client asks for, as its WebSocket upgrade request would. */
export interface WispMeta {
    /** the WebSocket subprotocol: given, the engine speaks Wisp version 2 */
    protocol?: string;
    /** `/` for Wisp, `/host:port` for wsproxy: one TCP stream, raw bytes */
    path?: string;
}

/** A connection's messages besides its packets. */
export type PortControl =
    /** client to engine: bytes it took off the port, for the engine's window */
    | { ack: number }
    /** either way: the end, with a WebSocket close code */
    | { close: number };

/** Messages to the service worker, the host window and the engine worker. */
export type FrontMessage =
    /** a client, to the service worker or the engine: its port comes along */
    | { wisp: "connect"; meta: WispMeta }
    /** a host window, to the service worker: a port to its engine */
    | { wisp: "host" }
    /** the service worker, to the windows: which of you hosts the engine? */
    | { wisp: "host?" }
    /** host.ts, to its worker: the engine module, and the options */
    | { wisp: "start"; wasm: string; options: object }
    /** host.ts, to its worker: a port that brings connections (the service worker's) */
    | { wisp: "front" }
    /** host.ts, to its worker: a WispEngine method; the answer comes on the port */
    | { wisp: "call"; method: EngineCall; args: unknown[] }
    /** the worker, to host.ts: the engine trapped, start another */
    | { wisp: "trap" };

/** What a host may ask of its engine (WispEngine's methods). */
export type EngineCall = "configure" | "metrics" | "listen" | "shutdown";

/** The answer to a call: its value, or why it failed. */
export type CallResult = { ok: unknown } | { error: string };

/** A client acknowledges what it took this often. */
export const ACK_EVERY = 128 << 10;

/** The engine's packets and messages left in flight to one client. */
export const PORT_WINDOW = 1 << 20;

export function isFront(d: unknown): d is FrontMessage {
    return typeof d === "object" && d !== null && "wisp" in d;
}
