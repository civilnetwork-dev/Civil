/**
 * Direct Sockets (https://wicg.github.io/direct-sockets/), which TypeScript's
 * DOM library does not have yet. Chrome exposes it in Isolated Web Apps, to
 * windows and dedicated workers only (Chrome 158 checked: not to shared or
 * service workers), with the `direct-sockets` permissions policy. Private
 * and loopback addresses also need `local-network` and `loopback-network`.
 */

type SocketDnsQueryType = "ipv4" | "ipv6";

interface TCPSocketOptions {
    sendBufferSize?: number;
    receiveBufferSize?: number;
    noDelay?: boolean;
    /** milliseconds, at least 1000: TCP keepalive on */
    keepAliveDelay?: number;
    dnsQueryType?: SocketDnsQueryType;
}

interface TCPSocketOpenInfo {
    /** a byte stream: BYOB readers work */
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<BufferSource>;
    remoteAddress: string;
    remotePort: number;
    localAddress: string;
    localPort: number;
}

declare class TCPSocket {
    constructor(
        remoteAddress: string,
        remotePort: number,
        options?: TCPSocketOptions,
    );
    readonly opened: Promise<TCPSocketOpenInfo>;
    readonly closed: Promise<undefined>;
    /** rejects while `opened` is pending or either stream is locked */
    close(): Promise<undefined>;
}

interface UDPMessage {
    data: BufferSource;
    remoteAddress?: string;
    remotePort?: number;
    dnsQueryType?: SocketDnsQueryType;
}

interface UDPSocketOptions {
    remoteAddress?: string;
    remotePort?: number;
    localAddress?: string;
    localPort?: number;
    sendBufferSize?: number;
    receiveBufferSize?: number;
    dnsQueryType?: SocketDnsQueryType;
    ipv6Only?: boolean;
}

interface UDPSocketOpenInfo {
    readable: ReadableStream<UDPMessage & { data: Uint8Array }>;
    writable: WritableStream<UDPMessage>;
    remoteAddress?: string;
    remotePort?: number;
    localAddress: string;
    localPort: number;
}

declare class UDPSocket {
    constructor(options?: UDPSocketOptions);
    readonly opened: Promise<UDPSocketOpenInfo>;
    readonly closed: Promise<undefined>;
    close(): Promise<undefined>;
}

interface TCPServerSocketOptions {
    /** omit to let the OS pick; 0 is refused */
    localPort?: number;
    backlog?: number;
    ipv6Only?: boolean;
}

interface TCPServerSocketOpenInfo {
    /** accepted connections */
    readable: ReadableStream<TCPSocket>;
    localAddress: string;
    localPort: number;
}

declare class TCPServerSocket {
    constructor(localAddress: string, options?: TCPServerSocketOptions);
    readonly opened: Promise<TCPServerSocketOpenInfo>;
    readonly closed: Promise<undefined>;
    close(): Promise<undefined>;
}
