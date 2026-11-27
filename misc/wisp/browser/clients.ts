// fallow-ignore-file unused-class-member
// The engine, its clients and targets call each other's members through
// references typed by `import type` (WispEngine.load builds the engine), which
// fallow does not follow; tsc checks every one of those calls.
/**
 * The engine's clients: a MessagePort (a page's connection, from the
 * service worker or the host window) or a TCP connection the engine
 * accepted (WispEngine.listen). What waits to go sits in two lanes, as in
 * the native engine's writer: the fast lane (control packets, small
 * streams) leaves before the bulk lane (streams past 64 KiB), so a big
 * download does not hold up a page's other requests. A window bounds the
 * bytes in flight: past it, sends wait and targets stop reading
 * (Target.room), so a slow client holds about a window, not a download.
 */
import type { WispEngine } from "./engine";
import { PORT_WINDOW, type PortControl } from "./protocol";
import { sleep, type Bytes } from "./targets";

/** A socket's writes in flight. */
const SOCKET_WINDOW = 512 << 10;
/** wsproxy on a socket: reading pauses while this much upload waits on the target. */
const RAW_PAUSE = 4 << 20;
/** After CLOSE_CONN, how long the socket's last writes may take. */
const CLOSE_MS = 10_000;
/** Room for the largest frame headers in front of a socket's download (WebSocket 10, Wisp 5). */
const SOCKET_HEAD = 15;

type Chunk = ArrayBuffer | Bytes;

export abstract class Client {
    /** wsproxy: raw bytes, not Wisp packets (the engine's MODE) */
    raw = false;
    /** client bytes handed to targets and not yet written or dropped */
    up = 0;
    #lanes: [Chunk[], Chunk[]] = [[], []];
    #flight = 0;
    #queued = 0;
    #room?: PromiseWithResolvers<void>;
    #ending = false;
    #gone = false;

    constructor(
        readonly engine: WispEngine,
        readonly id: number,
        readonly window: number,
    ) {}

    /** What a download leaves in front of its bytes for the frame headers. */
    abstract get reserve(): number;
    /** A download's frame: `len` bytes of `buf` from `at`, headers first. */
    abstract frame(
        buf: ArrayBuffer,
        at: number,
        len: number,
        lane: number,
    ): void;
    protected abstract transmit(b: Chunk): void;
    /** The end, after what was transmitted: `code` is a WebSocket close code. */
    protected abstract finish(code: number): Promise<void>;
    protected abstract release(): void;

    get full(): boolean {
        return this.#flight + this.#queued >= this.window;
    }

    room(): Promise<void> {
        if (!this.full || this.#gone) return Promise.resolve();
        return (this.#room ??= Promise.withResolvers<void>()).promise;
    }

    send(b: Chunk, lane: number): void {
        if (this.#ending) return;
        // the lanes are empty whenever the window has room (pump)
        if (this.#flight < this.window) return this.#out(b);
        this.#lanes[lane]!.push(b);
        this.#queued += b.byteLength;
    }

    #out(b: Chunk): void {
        this.#flight += b.byteLength;
        this.transmit(b);
    }

    /** `n` bytes in flight arrived. */
    protected landed(n: number): void {
        this.#flight -= n;
        for (const lane of this.#lanes) {
            while (lane.length && this.#flight < this.window) {
                const b = lane.shift()!;
                this.#queued -= b.byteLength;
                this.#out(b);
            }
        }
        if (!this.full && this.#room) {
            this.#room.resolve();
            this.#room = undefined;
        }
    }

    /** Upload bytes a target wrote (or dropped). */
    uploaded(bytes: number): void {
        this.up -= bytes;
    }

    /** CLOSE_CONN: what is queued still goes, then the end. */
    end(code: number): void {
        if (this.#ending) return;
        this.#ending = true;
        for (const lane of this.#lanes) for (const b of lane) this.transmit(b);
        this.#lanes = [[], []];
        this.#queued = 0;
        void this.finish(code).finally(() => this.gone());
    }

    /** Over, from either side: the engine frees the connection. */
    gone(): void {
        if (this.#gone) return;
        this.#gone = this.#ending = true;
        this.#lanes = [[], []];
        this.#room?.resolve();
        this.release();
        this.engine.closed(this);
    }
}

/** A page's connection: one Wisp packet (or wsproxy chunk) per message. */
export class PortClient extends Client {
    constructor(
        engine: WispEngine,
        id: number,
        readonly port: MessagePort,
    ) {
        super(engine, id, PORT_WINDOW);
        port.onmessage = e =>
            this.#message(e.data as ArrayBuffer | PortControl);
        // the page's side went away without a word (a closed tab, a crash)
        port.addEventListener("close", () => this.gone());
    }

    #message(d: ArrayBuffer | PortControl): void {
        if (d instanceof ArrayBuffer) return this.engine.fromPort(this, d);
        if ("ack" in d) return this.landed(d.ack);
        if ("close" in d) this.gone();
    }

    get reserve(): number {
        return this.raw ? 0 : 5;
    }

    frame(buf: ArrayBuffer, at: number, len: number, lane: number): void {
        // a port takes whole buffers: `at` is 0 here, and a short read is cut to size
        this.send(
            buf.byteLength === at + len ? buf : buf.transfer(at + len),
            lane,
        );
    }

    protected transmit(b: Chunk): void {
        // the engine's packets come as exact ArrayBuffers: moved, not copied
        if (b instanceof ArrayBuffer) this.port.postMessage(b, [b]);
        else this.port.postMessage(b.slice().buffer);
    }

    protected finish(code: number): Promise<void> {
        this.port.postMessage({ close: code } satisfies PortControl);
        return Promise.resolve();
    }

    protected release(): void {
        this.port.close();
    }
}

/** A TCP connection to the engine's listener: HTTP, then WebSocket frames. */
export class SocketClient extends Client {
    readonly #socket: TCPSocket;
    readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
    readonly #writer: WritableStreamDefaultWriter<BufferSource>;
    #drained?: PromiseWithResolvers<void>;

    constructor(
        engine: WispEngine,
        id: number,
        socket: TCPSocket,
        info: TCPSocketOpenInfo,
    ) {
        super(engine, id, SOCKET_WINDOW);
        this.#socket = socket;
        this.#reader = info.readable.getReader();
        this.#writer = info.writable.getWriter();
        void this.#read();
    }

    async #read(): Promise<void> {
        try {
            for (;;) {
                const { value, done } = await this.#reader.read();
                if (done) break;
                const wait = this.engine.fromSocket(this, value);
                if (wait > 0) await sleep(wait);
                while (this.raw && this.up > RAW_PAUSE)
                    await (this.#drained ??= Promise.withResolvers()).promise;
            }
        } catch {
            // a reset or a cancel: the same end
        }
        this.gone();
    }

    get reserve(): number {
        return SOCKET_HEAD;
    }

    frame(buf: ArrayBuffer, at: number, len: number, lane: number): void {
        this.send(new Uint8Array(buf, at, len), lane);
    }

    protected transmit(b: Chunk): void {
        const n = b.byteLength;
        this.#writer.write(b).then(
            () => this.landed(n),
            () => this.gone(),
        );
    }

    uploaded(bytes: number): void {
        super.uploaded(bytes);
        if (this.up <= RAW_PAUSE / 2 && this.#drained) {
            this.#drained.resolve();
            this.#drained = undefined;
        }
    }

    protected async finish(): Promise<void> {
        // the close waits for the writes before it; a peer that reads nothing gets cut off
        await Promise.race([this.#writer.close(), sleep(CLOSE_MS)]).catch(
            () => {},
        );
    }

    protected release(): void {
        this.#drained?.resolve();
        this.#reader.cancel().catch(() => {});
        this.#writer.abort().catch(() => {});
        // close() refuses while a stream is locked
        this.#reader.releaseLock();
        this.#writer.releaseLock();
        this.#socket.close().catch(() => {});
    }
}
