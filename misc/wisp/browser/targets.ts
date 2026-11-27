// fallow-ignore-file unused-class-member
// The engine, its clients and targets call each other's members through
// references typed by `import type` (WispEngine.load builds the engine), which
// fallow does not follow; tsc checks every one of those calls.
/**
 * The engine's targets on Direct Sockets: one TCP or UDP connection per
 * stream, as the native engine's stream.rs runs them. Downloads read into a
 * buffer with room for the frame headers in front, so a read leaves as one
 * frame: a port client gets the very buffer when the read filled it.
 */
import type { Client } from "./clients";
import type { WispEngine } from "./engine";

// Wisp close reasons (../native/src/packet.rs)
const CLOSE_VOLUNTARY = 0x02;
const CLOSE_NETWORK = 0x03;
const CLOSE_UNREACHABLE = 0x42;
const CLOSE_TIMEOUT = 0x43;
const CLOSE_REFUSED = 0x44;
const CLOSE_DATA_TIMEOUT = 0x47;

// OPEN flags (src/out.rs)
export const OPEN_ADDRS = 2;
const OPEN_V4 = 8;

/** After a client CLOSE, how long writing its queued data may take. */
const DRAIN_MS = 10_000;
/** Happy Eyeballs: the next address starts after this, while the last one still tries. */
const STAGGER_MS = 250;
/** TCP keepalive, as the native engine's: an idle dead peer goes in minutes. */
const KEEPALIVE_MS = 120_000;
/** A target socket's send and receive buffers. */
const SOCKET_BUFFER = 1 << 20;
/** Reads grow while they fill the buffer and fall back once they come up short, so an idle stream holds the small size. */
const READ_MIN = 16 << 10;
const READ_MAX = 64 << 10;
/** Bytes the engine keeps or hands on: always over an ArrayBuffer of their own. */
export type Bytes = Uint8Array<ArrayBuffer>;

const noop = () => {};
export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Close a socket once its connect settles: close() refuses while it is pending. */
function quietClose(s: TCPSocket | UDPSocket): void {
    s.opened.then(() => s.close()).catch(noop);
}

/** Chrome's net error names, in a failed connect's message. */
function connectReason(e: unknown): number {
    const text = String((e as Error)?.message ?? e);
    if ((e as DOMException)?.name === "TimeoutError" || /TIMED_OUT/i.test(text))
        return CLOSE_TIMEOUT;
    if (/REFUSED/i.test(text)) return CLOSE_REFUSED;
    if (
        /UNREACHABLE|NAME_NOT_RESOLVED|ADDRESS_INVALID|NAME_RESOLUTION/i.test(
            text,
        )
    )
        return CLOSE_UNREACHABLE;
    return CLOSE_NETWORK;
}

/** A read or write error on an open target: a TCP timeout is 0x47, anything else 0x03. */
function dataReason(e: unknown): number {
    return /TIMED_OUT|UNREACHABLE|REFUSED|RESET/i.test(
        String((e as Error)?.message ?? e),
    )
        ? CLOSE_DATA_TIMEOUT
        : CLOSE_NETWORK;
}

interface Opened {
    socket: TCPSocket;
    info: TCPSocketOpenInfo;
}

/**
 * Connect to the first address that answers, starting the next one every
 * STAGGER_MS while earlier ones still try, all within `timeoutMs`.
 */
function connectAny(
    hosts: string[],
    port: number,
    options: TCPSocketOptions,
    timeoutMs: number,
): Promise<Opened> {
    const { promise, resolve, reject } = Promise.withResolvers<Opened>();
    const tried: TCPSocket[] = [];
    let [next, failed, settled] = [0, 0, false];
    let stagger: ReturnType<typeof setTimeout> | undefined;
    const settle = (keep?: TCPSocket) => {
        settled = true;
        clearTimeout(stagger);
        clearTimeout(deadline);
        for (const s of tried) if (s !== keep) quietClose(s);
    };
    const deadline = setTimeout(() => {
        settle();
        reject(new DOMException("connect timed out", "TimeoutError"));
    }, timeoutMs);
    const fail = (e: unknown): void => {
        if (settled) return;
        if (++failed < hosts.length) return attempt();
        settle();
        reject(e);
    };
    const attempt = (): void => {
        if (settled || next >= hosts.length) return;
        clearTimeout(stagger);
        let s: TCPSocket;
        try {
            s = new TCPSocket(hosts[next++]!, port, options);
        } catch (e) {
            return fail(e);
        }
        tried.push(s);
        stagger = setTimeout(attempt, STAGGER_MS);
        s.opened.then(info => {
            if (settled) return quietClose(s);
            settle(s);
            resolve({ socket: s, info });
        }, fail);
    };
    attempt();
    return promise;
}

/** One stream's target. */
export abstract class Target {
    /** client payloads not yet written, and their bytes */
    protected readonly up: Bytes[] = [];
    upBytes = 0;
    /** ended: nothing more goes either way */
    done = false;
    protected live = false;

    constructor(
        readonly engine: WispEngine,
        readonly handle: number,
        readonly client: Client,
    ) {}

    abstract open(hosts: string[], port: number, flags: number): Promise<void>;
    protected abstract flush(): void;
    /** Proxy handshake bytes, before any client bytes: only TCP has them. */
    first(_b: Bytes): void {}

    push(b: Bytes): void {
        if (this.done) return;
        this.up.push(b);
        this.upBytes += b.byteLength;
        if (this.live) this.flush();
    }

    /** `now`: drop what is queued; otherwise write it first, for up to DRAIN_MS. */
    abstract close(now: boolean): void;

    protected forget(): void {
        this.done = true;
        if (this.engine.targets.get(this.handle) === this)
            this.engine.targets.delete(this.handle);
        // what it never wrote no longer waits on the client's account
        if (this.upBytes) this.client.uploaded(this.upBytes);
        this.upBytes = 0;
    }

    /** Its unwritten client bytes, for the stream's next connect (CLOSE_TARGET 2). */
    take(): Bytes[] {
        this.upBytes = 0;
        return this.up.splice(0);
    }

    protected fail(e: unknown): void {
        if (this.done) return;
        this.forget();
        this.engine.failed(
            this,
            connectReason(e),
            (e as DOMException)?.name === "TimeoutError",
        );
    }

    protected ended(reason: number): void {
        if (this.done) return;
        this.forget();
        this.engine.ended(this, reason);
    }

    /** `n` bytes landed in `buf` after `reserve`: send them as one frame. */
    protected frame(buf: ArrayBuffer, reserve: number, n: number): boolean {
        const r = this.engine.down(this, n);
        if (r & 0x10000) return false;
        const hl = r & 0xff;
        new Uint8Array(buf, reserve - hl, hl).set(this.engine.head(hl));
        this.client.frame(buf, reserve - hl, hl + n, (r >> 8) & 1);
        return true;
    }

    /** The client's queue is full: no new upload credit until it drains. */
    protected async room(): Promise<void> {
        this.engine.waiting(this, true);
        await this.client.room();
        this.engine.waiting(this, false);
    }

    protected wrote(packets: number, bytes: number): void {
        if (this.done) return; // forget() settled its account
        this.upBytes -= bytes;
        this.engine.written(this, packets, bytes);
        this.client.uploaded(bytes);
    }
}

export class TcpTarget extends Target {
    #socket?: TCPSocket;
    #reader?: ReadableStreamBYOBReader;
    #writer?: WritableStreamDefaultWriter<BufferSource>;
    #hs: Bytes[] = [];
    #flushing = false;
    #closing = false;

    async open(hosts: string[], port: number, flags: number): Promise<void> {
        const cfg = this.engine.config;
        // Chrome's buffers between the socket and the page are small by default
        const options: TCPSocketOptions = {
            noDelay: true,
            receiveBufferSize: SOCKET_BUFFER,
            sendBufferSize: SOCKET_BUFFER,
        };
        if (cfg.keepalive) options.keepAliveDelay = KEEPALIVE_MS;
        if (flags & OPEN_V4) options.dnsQueryType = "ipv4";
        let got: Opened;
        try {
            got = await connectAny(hosts, port, options, cfg.connect_timeout);
        } catch (e) {
            return this.fail(e);
        }
        if (this.done) return quietClose(got.socket);
        this.#socket = got.socket;
        this.#reader = got.info.readable.getReader({ mode: "byob" });
        this.#writer = got.info.writable.getWriter();
        const verdict = this.engine.opened(this, got.info.remoteAddress);
        if (verdict === 2) return this.#handshake();
        if (verdict === 0) this.#start();
    }

    first(b: Bytes): void {
        this.#hs.push(b);
        void this.#writeFirst();
    }

    async #writeFirst(): Promise<void> {
        for (const b of this.#hs.splice(0))
            await this.#writer?.write(b).catch(noop);
    }

    /** The upstream proxy's reply, until the tunnel opens. */
    async #handshake(): Promise<void> {
        try {
            await this.#writeFirst();
            for (;;) {
                const { value, done } = await this.#reader!.read(
                    new Uint8Array(4096),
                );
                if (done || !value || this.done)
                    return this.ended(CLOSE_NETWORK);
                const r = this.engine.handshake(this, value);
                if (this.done || r === 2) return;
                if (r === 1) return this.#start();
            }
        } catch (e) {
            this.ended(dataReason(e));
        }
    }

    #start(): void {
        this.live = true;
        this.flush();
        void this.#download();
    }

    async #download(): Promise<void> {
        const reserve = this.client.reserve;
        let size = READ_MIN;
        try {
            for (;;) {
                if (this.client.full) await this.room();
                if (this.done) return;
                const into = new Uint8Array(
                    new ArrayBuffer(reserve + size),
                    reserve,
                    size,
                );
                const { value, done } = await this.#reader!.read(into);
                if (this.done) return;
                if (done || !value) return this.ended(CLOSE_VOLUNTARY);
                const n = value.byteLength;
                size =
                    n === size
                        ? Math.min(size * 2, READ_MAX)
                        : n < size / 4
                          ? READ_MIN
                          : size;
                if (!this.frame(value.buffer, reserve, n)) return;
                const wait = this.engine.delay();
                if (wait > 0) await sleep(wait);
            }
        } catch (e) {
            this.ended(dataReason(e));
        }
    }

    protected flush(): void {
        if (this.#flushing || !this.live) return;
        this.#flushing = true;
        void this.#flushAll().finally(() => {
            this.#flushing = false;
            if (this.#closing) this.#finish();
        });
    }

    async #flushAll(): Promise<void> {
        try {
            while (this.up.length && !this.done) {
                const wait = this.engine.pace(this, this.upBytes);
                if (wait > 0) await sleep(wait);
                const batch = this.up.splice(0);
                let [bytes, last] = [0, Promise.resolve()];
                for (const b of batch) {
                    bytes += b.byteLength;
                    last.catch(noop);
                    last = this.#writer!.write(b);
                }
                await last;
                this.wrote(batch.length, bytes);
            }
        } catch (e) {
            this.ended(dataReason(e));
        }
    }

    close(now: boolean): void {
        if (this.done) return;
        if (now || !this.live) return this.#abort();
        // the client closed the stream: what it sent still goes, then the target closes
        this.#closing = true;
        setTimeout(() => this.#abort(), DRAIN_MS);
        if (!this.#flushing) this.#finish();
    }

    #finish(): void {
        if (this.up.length && !this.done) return this.flush();
        this.forget();
        void this.#writer
            ?.close()
            .catch(noop)
            .finally(() => this.#abort());
    }

    #abort(): void {
        this.forget();
        this.#reader?.cancel().catch(noop);
        this.#writer?.abort().catch(noop);
        if (this.#socket) quietClose(this.#socket);
    }
}

export class UdpTarget extends Target {
    #socket?: UDPSocket;
    #writer?: WritableStreamDefaultWriter<UDPMessage>;
    #reader?: ReadableStreamDefaultReader<UDPMessage & { data: Uint8Array }>;

    async open(hosts: string[], port: number, flags: number): Promise<void> {
        const options: UDPSocketOptions = {
            remoteAddress: hosts[0]!,
            remotePort: port,
        };
        if (flags & OPEN_V4) options.dnsQueryType = "ipv4";
        let info: UDPSocketOpenInfo;
        try {
            this.#socket = new UDPSocket(options);
            const late = sleep(this.engine.config.connect_timeout).then(() =>
                Promise.reject(new DOMException("timed out", "TimeoutError")),
            );
            info = await Promise.race([this.#socket.opened, late]);
        } catch (e) {
            return this.fail(e);
        }
        if (this.done) return quietClose(this.#socket);
        this.#writer = info.writable.getWriter();
        this.#reader = info.readable.getReader();
        if (this.engine.opened(this, info.remoteAddress ?? hosts[0]!) !== 0)
            return this.close(true);
        this.live = true;
        this.flush();
        void this.#download();
    }

    async #download(): Promise<void> {
        const reserve = this.client.reserve;
        try {
            for (;;) {
                const { value, done } = await this.#reader!.read();
                if (this.done) return;
                if (done || !value) return this.ended(CLOSE_VOLUNTARY);
                // a full client loses datagrams, as the network would
                if (this.client.full) continue;
                const buf = new ArrayBuffer(reserve + value.data.byteLength);
                new Uint8Array(buf, reserve).set(value.data);
                if (!this.frame(buf, reserve, value.data.byteLength)) return;
            }
        } catch (e) {
            this.ended(dataReason(e));
        }
    }

    protected flush(): void {
        if (!this.live) return;
        let bytes = 0;
        const batch = this.up.splice(0);
        for (const data of batch) {
            bytes += data.byteLength;
            // an ICMP error for one datagram does not end the stream
            this.#writer!.write({ data }).catch(noop);
        }
        if (batch.length) this.wrote(batch.length, bytes);
    }

    close(_now: boolean): void {
        if (this.done) return;
        this.forget();
        this.#reader?.cancel().catch(noop);
        this.#writer?.abort().catch(noop);
        if (this.#socket) quietClose(this.#socket);
    }
}

/** `ip:port`, `[v6]:port` */
export function splitHostPort(a: string): [string, number] {
    const i = a.lastIndexOf(":");
    return [a.slice(0, i).replace(/^\[|\]$/g, ""), Number(a.slice(i + 1))];
}

/** A `dns_server`: one connected UDP socket, opened on the first query. */
export class DnsSocket {
    #writer?: Promise<WritableStreamDefaultWriter<UDPMessage>>;
    #socket?: UDPSocket;

    constructor(
        readonly engine: WispEngine,
        readonly address: string,
    ) {}

    send(data: Bytes): void {
        (this.#writer ??= this.#open())
            .then(w => w.write({ data }))
            .catch(e => {
                this.#writer = undefined;
                console.warn(`[wisp] dns_server ${this.address}:`, e);
            });
    }

    async #open(): Promise<WritableStreamDefaultWriter<UDPMessage>> {
        const [remoteAddress, remotePort] = splitHostPort(this.address);
        this.#socket = new UDPSocket({ remoteAddress, remotePort });
        const info = await this.#socket.opened;
        void this.#read(info.readable.getReader());
        return info.writable.getWriter();
    }

    async #read(
        r: ReadableStreamDefaultReader<UDPMessage & { data: Uint8Array }>,
    ): Promise<void> {
        for (;;) {
            const { value, done } = await r
                .read()
                .catch(() => ({ value: undefined, done: true }));
            if (done || !value) break;
            this.engine.dnsAnswer(value.data);
        }
        this.#writer = undefined;
    }

    close(): void {
        if (this.#socket) quietClose(this.#socket);
    }
}
