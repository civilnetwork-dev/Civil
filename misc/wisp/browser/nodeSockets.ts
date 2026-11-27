/**
 * Direct Sockets over node:net and node:dgram, for the engine's tests: the
 * classes Chrome gives an Isolated Web App, as much of them as engine.ts,
 * clients.ts and targets.ts use (BYOB reads, connected UDP, a listener).
 */
import { createSocket, type Socket as Datagrams } from "node:dgram";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

const noop = () => {};

/** A stream the reader cancelled is closed already: closing it again throws. */
function closeQuietly(c: { close(): void }): void {
    try {
        c.close();
    } catch {
        // cancelled
    }
}

function bytes(b: BufferSource): Uint8Array {
    return b instanceof ArrayBuffer
        ? new Uint8Array(b)
        : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
}

function streams(
    sock: Socket,
): Pick<TCPSocketOpenInfo, "readable" | "writable"> {
    const readable = new ReadableStream(
        {
            type: "bytes",
            start(c) {
                sock.on("data", (b: Buffer) => {
                    // a copy: Buffers share pooled memory, and a byte stream takes its chunk's buffer
                    c.enqueue(new Uint8Array(b));
                    if ((c.desiredSize ?? 1) <= 0) sock.pause();
                });
                sock.on("end", () => {
                    closeQuietly(c);
                    // a BYOB read that waits gets the end
                    c.byobRequest?.respond(0);
                });
                sock.on("error", e => c.error(e));
            },
            pull: () => void sock.resume(),
            cancel: () => void sock.destroy(),
        },
        { highWaterMark: 64 << 10 },
    );
    const writable = new WritableStream<BufferSource>({
        write: chunk =>
            new Promise<void>((resolve, reject) =>
                sock.write(bytes(chunk), e => (e ? reject(e) : resolve())),
            ),
        close: () => new Promise<void>(resolve => sock.end(resolve)),
        abort: () => void sock.destroy(),
    });
    return { readable: readable as TCPSocketOpenInfo["readable"], writable };
}

function opened(sock: Socket): TCPSocketOpenInfo {
    return {
        ...streams(sock),
        remoteAddress: sock.remoteAddress ?? "",
        remotePort: sock.remotePort ?? 0,
        localAddress: sock.localAddress ?? "",
        localPort: sock.localPort ?? 0,
    };
}

class NodeTCPSocket {
    readonly opened: Promise<TCPSocketOpenInfo>;
    readonly closed: Promise<undefined>;
    readonly #sock: Socket;

    constructor(
        host: string,
        port: number,
        options: TCPSocketOptions = {},
        accepted?: Socket,
    ) {
        const sock = (this.#sock =
            accepted ??
            connect({
                host,
                port,
                noDelay: options.noDelay,
                family: options.dnsQueryType === "ipv4" ? 4 : undefined,
            }));
        this.closed = new Promise(r => sock.once("close", () => r(undefined)));
        this.opened = accepted
            ? Promise.resolve(opened(sock))
            : new Promise((resolve, reject) => {
                  sock.once("error", reject);
                  sock.once("connect", () => resolve(opened(sock)));
              });
        this.opened.catch(noop);
    }

    close(): Promise<undefined> {
        this.#sock.destroy();
        return this.closed;
    }
}

class NodeUDPSocket {
    readonly opened: Promise<UDPSocketOpenInfo>;
    readonly closed: Promise<undefined>;
    readonly #s: Datagrams;

    constructor(o: UDPSocketOptions = {}) {
        const s = (this.#s = createSocket(
            o.remoteAddress?.includes(":") ? "udp6" : "udp4",
        ));
        this.closed = new Promise(r => s.once("close", () => r(undefined)));
        this.opened = new Promise((resolve, reject) => {
            s.once("error", reject);
            s.connect(o.remotePort ?? 0, o.remoteAddress, () => {
                // an ICMP error on one datagram ends nothing
                s.on("error", noop);
                const readable = new ReadableStream<
                    UDPMessage & { data: Uint8Array }
                >({
                    start(c) {
                        s.on("message", m =>
                            c.enqueue({ data: new Uint8Array(m) }),
                        );
                        s.once("close", () => closeQuietly(c));
                    },
                    cancel: () => this.close().then(noop),
                });
                const writable = new WritableStream<UDPMessage>({
                    write: m =>
                        new Promise<void>((res, rej) =>
                            s.send(bytes(m.data), e => (e ? rej(e) : res())),
                        ),
                    close: () => this.close().then(noop),
                    abort: () => this.close().then(noop),
                });
                const [local, remote] = [s.address(), s.remoteAddress()];
                resolve({
                    readable,
                    writable,
                    remoteAddress: remote.address,
                    remotePort: remote.port,
                    localAddress: local.address,
                    localPort: local.port,
                });
            });
        });
        this.opened.catch(noop);
    }

    close(): Promise<undefined> {
        try {
            this.#s.close();
        } catch {
            // closed already
        }
        return this.closed;
    }
}

class NodeTCPServerSocket {
    readonly opened: Promise<TCPServerSocketOpenInfo>;
    readonly closed: Promise<undefined>;
    readonly #server = createServer({ noDelay: true });

    constructor(host: string, options: TCPServerSocketOptions = {}) {
        const server = this.#server;
        this.closed = new Promise(r =>
            server.once("close", () => r(undefined)),
        );
        this.opened = new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(options.localPort ?? 0, host, () => {
                const readable = new ReadableStream<TCPSocket>({
                    start(c) {
                        server.on("connection", sock =>
                            c.enqueue(
                                new NodeTCPSocket(
                                    "",
                                    0,
                                    {},
                                    sock,
                                ) as unknown as TCPSocket,
                            ),
                        );
                        server.once("close", () => closeQuietly(c));
                    },
                    cancel: () => void server.close(),
                });
                const a = server.address() as AddressInfo;
                resolve({
                    readable,
                    localAddress: a.address,
                    localPort: a.port,
                });
            });
        });
    }

    close(): Promise<undefined> {
        this.#server.close();
        return this.closed;
    }
}

/** Direct Sockets' globals, as an Isolated Web App has them. */
export function installNodeSockets(): void {
    Object.assign(globalThis, {
        TCPSocket: NodeTCPSocket,
        UDPSocket: NodeUDPSocket,
        TCPServerSocket: NodeTCPServerSocket,
    });
}
