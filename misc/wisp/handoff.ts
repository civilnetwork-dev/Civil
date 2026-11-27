import type { IncomingMessage } from "node:http";
import { connect, type NetConnectOpts, type Socket } from "node:net";

import {
    adopt,
    bridgeAddress,
    frontPeer,
    takeover,
    ticket,
} from "./native/index.js";

/** Where the engine's front door relays from: it connects over loopback. */
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * The client behind a connection the engine's front door relays (`listen`
 * with `forward`, see run.ts): the socket's peer is the engine, on loopback,
 * and its port names the relay. Undefined for any other socket.
 */
export function frontClient(socket: {
    remoteAddress?: string;
    remotePort?: number;
}): string | undefined {
    if (!socket.remotePort || !LOOPBACK.has(socket.remoteAddress ?? "")) {
        return undefined;
    }
    return frontPeer(socket.remotePort) ?? undefined;
}

/** The libuv handle under a Node.js socket. Bun's sockets have none. */
type Handle = { fd?: number; readStop?(): number; readStart?(): number };

let bridgeTarget: NetConnectOpts | undefined;

function bridge(): NetConnectOpts {
    if (!bridgeTarget) {
        const a = bridgeAddress();
        bridgeTarget = a.path
            ? { path: a.path }
            : { host: a.host, port: a.port ?? 0 };
    }
    return bridgeTarget;
}

/** What the engine needs to know about an upgrade request. */
export function wispMeta(req: IncomingMessage, ip: string | undefined): string {
    return JSON.stringify({
        ip: ip ?? null,
        key: req.headers["sec-websocket-key"] ?? "",
        protocol: req.headers["sec-websocket-protocol"] ?? null,
        path: req.url ?? "/",
    });
}

/**
 * Hands an authorized Wisp upgrade to the native engine, which answers the
 * handshake and does all WebSocket and Wisp work. A connection the engine's
 * front door relays is taken over by the engine, which then serves the
 * client's own socket, so no JavaScript runs in its data path on any runtime
 * or OS. Without the front door, Node.js on Unix gives the socket itself
 * away; elsewhere (Bun exposes no file descriptor, Windows has none to
 * share) the bytes go through the engine's private bridge, and this process
 * only copies them.
 */
export function handOff(socket: Socket, head: Buffer, meta: string): void {
    if (
        socket.remotePort &&
        LOOPBACK.has(socket.remoteAddress ?? "") &&
        takeover(socket.remotePort, head, meta)
    ) {
        // The engine waits for this side's end of the relay before it
        // answers the handshake on the client's socket.
        socket.destroy();
        return;
    }
    const handle = (socket as Socket & { _handle?: Handle })._handle;
    if (
        !("encrypted" in socket) &&
        typeof handle?.fd === "number" &&
        handle.fd >= 0
    ) {
        // The client sends nothing before the engine's 101, but libuv must not
        // read the socket once the engine shares it.
        handle.readStop?.();
        try {
            adopt(handle.fd, head, meta);
            socket.destroy();
            return;
        } catch (error) {
            console.error("Wisp adopt failed, using the bridge:", error);
            handle.readStart?.();
        }
    }
    const engine = connect(bridge());
    socket.setNoDelay(true);
    // The engine cannot set this on a socket it does not own.
    socket.setKeepAlive(true, 60_000);
    engine.setNoDelay(true);
    engine.write(Buffer.concat([ticket(meta), head]));
    socket.pipe(engine).pipe(socket);
    const close = () => {
        socket.destroy();
        engine.destroy();
    };
    socket.on("error", close).on("close", close);
    engine.on("error", close).on("close", close);
}
