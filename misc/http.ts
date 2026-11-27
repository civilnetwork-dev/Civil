import type { IncomingMessage } from "node:http";

import type { HttpBindings } from "@hono/node-server";
import type { Context } from "hono";

/**
 * Hono environment for every route run.ts serves. @hono/node-server passes the
 * Node request and response as bindings, which is how a handler reaches the
 * socket's peer address.
 */
export type AppEnv = { Bindings: HttpBindings };

type Peer = { remoteAddress?: string; remotePort?: number };

let frontDoorClient: (socket: Peer) => string | undefined = () => undefined;

/**
 * run.ts puts the Wisp engine's front door on the public port, and the front
 * door relays every connection to this server over loopback: `f` tells the
 * client of such a socket (undefined for any other).
 */
export function setFrontDoorClient(f: (socket: Peer) => string | undefined) {
    frontDoorClient = f;
}

/** The socket's peer: the client itself, also behind the front door. */
export function socketPeer(socket: Peer): string | undefined {
    return frontDoorClient(socket) ?? socket.remoteAddress;
}

/**
 * The visitor's address, resolved the way Express resolved `req.ip` with
 * `trust proxy: 1`. Without `REVERSE_PROXY` it is the socket's peer. Behind the
 * one reverse-proxy hop `REVERSE_PROXY` declares, it is the last
 * `x-forwarded-for` entry: that hop appended it, while every entry before it
 * came from the client and can be forged.
 */
export function clientIp(c: Context<AppEnv>): string | undefined {
    return resolveIp(
        socketPeer(c.env.incoming.socket),
        c.req.header("x-forwarded-for"),
    );
}

/** `clientIp` for a request Hono never routes: a WebSocket upgrade. */
export function requestIp(req: IncomingMessage): string | undefined {
    return resolveIp(
        socketPeer(req.socket),
        req.headers["x-forwarded-for"]?.toString(),
    );
}

function resolveIp(
    peer: string | undefined,
    forwardedFor: string | undefined,
): string | undefined {
    if (!process.env.REVERSE_PROXY) return peer;
    return forwardedFor?.split(",").at(-1)?.trim() || peer;
}

/**
 * The request's JSON body, or `{}` when it is missing or malformed. Handlers
 * validate the fields they need and answer 400 themselves, as they did when
 * Express's `json()` parser supplied `req.body`.
 */
export async function readJsonBody<T extends object>(
    c: Context,
): Promise<Partial<T>> {
    try {
        const body: unknown = await c.req.json();
        return body !== null && typeof body === "object"
            ? (body as Partial<T>)
            : {};
    } catch {
        return {};
    }
}
