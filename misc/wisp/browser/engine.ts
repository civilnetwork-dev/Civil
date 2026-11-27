// fallow-ignore-file unused-class-member
// The engine, its clients and targets call each other's members through
// references typed by `import type` (WispEngine.load builds the engine), which
// fallow does not follow; tsc checks every one of those calls.
/**
 * The engine's host: the WebAssembly Wisp engine (src/lib.rs) and the
 * sockets it runs on, over Direct Sockets. It runs where Direct Sockets
 * is: an Isolated Web App's window or dedicated worker (worker.ts);
 * Chrome 158 has no sockets in service or shared workers.
 *
 * Each engine call leaves its commands in the outbox (src/out.rs), which
 * #run carries out right after the call. Payloads cross the boundary only
 * where the engine must see them: a port's DATA payloads stay here, and a
 * download's bytes go out with headers the engine made (Target.frame).
 */
import { PortClient, SocketClient, type Client } from "./clients";
import type { WispMeta } from "./protocol";
import {
    DnsSocket,
    OPEN_ADDRS,
    TcpTarget,
    UdpTarget,
    sleep,
    splitHostPort,
    type Bytes,
    type Target,
} from "./targets";

// outbox commands (src/out.rs)
const SEND = 1;
const OPEN = 2;
const WRITE = 3;
const CLOSE_TARGET = 4;
const CLOSE_CONN = 5;
const LOG = 6;
const DNS = 7;
const MODE = 8;
const TEXT = 9;
const HANDSHAKE = 10;
const UDP = 2;
/** Wisp's DATA packet type */
const DATA = 2;
/** The engine's timers (handshake deadlines, DNS retries, the drain) run this often. */
const TICK_MS = 500;
const LOG_LEVELS = ["error", "warn", "info", "debug"] as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const noop = () => {};

/** The module's exports (src/lib.rs); sizes are wasm32 `usize`, ids `u32`. */
interface Exports {
    memory: WebAssembly.Memory;
    wisp_buf(len: number): number;
    wisp_out(): number;
    wisp_out_len(): number;
    wisp_head(): number;
    wisp_delay(): number;
    wisp_configure(len: number): number;
    wisp_conn_open(kind: number, len: number): number;
    wisp_conn_input(conn: number, len: number): void;
    wisp_conn_data(conn: number, sid: number, n: number): number;
    wisp_conn_closed(conn: number): void;
    wisp_target_opened(handle: number, len: number): number;
    wisp_target_input(handle: number, len: number): number;
    wisp_target_down(handle: number, n: number): number;
    wisp_target_written(handle: number, packets: number, bytes: number): void;
    wisp_target_waiting(handle: number, waiting: number): void;
    wisp_target_pace(handle: number, n: number): number;
    wisp_target_failed(handle: number, reason: number, timedOut: number): void;
    wisp_target_closed(handle: number, reason: number): void;
    wisp_dns_answer(len: number): void;
    wisp_tick(): number;
    wisp_stop(level: number): void;
    wisp_metrics(kind: number): void;
}

/** What the host needs of the options (Config::host_json, src/config.rs); times in ms. */
export interface HostConfig {
    connect_timeout: number;
    drain_timeout: number;
    keepalive: boolean;
    graceful_close: boolean;
    metrics_interval: number | null;
    metrics_listen: string | null;
    dns_servers: string[];
    log_level: number;
    upstream: string | null;
    skipped_hosts: number;
}

/** The built module: its bytes, a fetch of them, or where to fetch them. */
export type EngineSource =
    | BufferSource
    | Response
    | Promise<Response>
    | WebAssembly.Module
    | URL
    | string;

export interface ListenOptions {
    /** `::` (default) or `0.0.0.0` for every interface */
    host?: string;
    /** omit for one the OS picks */
    port?: number;
    /** serve Prometheus text at /metrics instead of Wisp */
    metrics?: boolean;
}

export interface Listener {
    address: string;
    port: number;
    close(): Promise<void>;
}

export class WispEngine {
    config = {} as HostConfig;
    /** the open targets, by handle */
    readonly targets = new Map<number, Target>();
    readonly #clients = new Map<number, Client>();
    /** client bytes for handles whose target has not opened yet */
    readonly #early = new Map<number, Bytes[]>();
    readonly #servers = new Set<() => Promise<void>>();
    readonly #x: Exports;
    #u8 = new Uint8Array(0);
    #dns: DnsSocket[] = [];
    #ticking?: ReturnType<typeof setInterval>;
    #metricsTimer?: ReturnType<typeof setInterval>;
    #metricsServer?: Promise<Listener | undefined>;

    private constructor(x: Exports) {
        this.#x = x;
    }

    /** Instantiate the engine, then apply `options` (configure). */
    static async load(
        source: EngineSource,
        options: object = {},
    ): Promise<WispEngine> {
        let memory: WebAssembly.Memory | undefined;
        const imports = {
            env: {
                now: () => performance.now(),
                random: (ptr: number, len: number) => {
                    crypto.getRandomValues(
                        new Uint8Array(memory!.buffer, ptr >>> 0, len >>> 0),
                    );
                },
            },
        };
        const instance = await instantiate(source, imports);
        const x = instance.exports as unknown as Exports;
        memory = x.memory;
        const engine = new WispEngine(x);
        engine.configure(options);
        return engine;
    }

    /**
     * The native engine's options (its configure(), ../native/src/config.rs),
     * plus `auth`. Refused options throw, and nothing changes; open
     * connections keep the options they started with.
     */
    configure(options: object = {}): HostConfig {
        const r = this.#x.wisp_configure(
            this.#putText(JSON.stringify(options)),
        );
        const text = this.#run() ?? "";
        if (r !== 0) throw new Error(`wisp options: ${text}`);
        const cfg = JSON.parse(text) as HostConfig;
        const old: Partial<HostConfig> = this.config;
        this.config = cfg;
        if (cfg.dns_servers.join() !== old.dns_servers?.join()) {
            for (const d of this.#dns) d.close();
            this.#dns = cfg.dns_servers.map(a => new DnsSocket(this, a));
        }
        clearInterval(this.#metricsTimer);
        if (cfg.metrics_interval)
            this.#metricsTimer = setInterval(
                () => console.info("[wisp]", this.#metrics(1)),
                cfg.metrics_interval,
            );
        if (cfg.metrics_listen !== (old.metrics_listen ?? null)) {
            void this.#metricsServer?.then(l => l?.close());
            this.#metricsServer = cfg.metrics_listen
                ? this.#listenMetrics(cfg.metrics_listen)
                : undefined;
        }
        return cfg;
    }

    #listenMetrics(at: string): Promise<Listener | undefined> {
        const [host, port] = splitHostPort(at);
        return this.listen({ host, port, metrics: true }).catch(e => {
            console.warn(`[wisp] metrics_listen ${at}:`, e);
            return undefined;
        });
    }

    /** The counters as Prometheus text, as /metrics serves them. */
    metrics(): string {
        return this.#metrics(0);
    }

    #metrics(kind: number): string {
        this.#x.wisp_metrics(kind);
        return this.#run() ?? "";
    }

    /** A page's connection, with what its WebSocket upgrade would have asked for. */
    accept(port: MessagePort, meta: WispMeta = {}): void {
        // only what a page may choose: no peer address, no key
        const json = JSON.stringify({
            protocol: meta.protocol,
            path: meta.path,
        });
        const id = this.#x.wisp_conn_open(0, this.#putText(json)) >>> 0;
        this.#clients.set(id, new PortClient(this, id, port));
        this.#run();
        this.#tick();
    }

    /** Serve Wisp on a TCP port, as the native engine's listen() does. */
    async listen(options: ListenOptions = {}): Promise<Listener> {
        const { host = "::", port, metrics = false } = options;
        const server = new TCPServerSocket(
            host,
            port ? { localPort: port } : undefined,
        );
        const info = await server.opened;
        const reader = info.readable.getReader();
        const close = async () => {
            this.#servers.delete(close);
            // close() refuses while the readable is locked
            await reader.cancel().catch(noop);
            reader.releaseLock();
            await server.close().catch(noop);
        };
        this.#servers.add(close);
        void (async () => {
            for (;;) {
                const { value, done } = await reader
                    .read()
                    .catch(() => ({ value: undefined, done: true }));
                if (done || !value) break;
                void this.#serve(value, metrics ? 2 : 1);
            }
            this.#servers.delete(close);
        })();
        return { address: info.localAddress, port: info.localPort, close };
    }

    async #serve(socket: TCPSocket, kind: number): Promise<void> {
        let info: TCPSocketOpenInfo;
        try {
            info = await socket.opened;
        } catch {
            return;
        }
        const peer = this.#putText(info.remoteAddress);
        const id = this.#x.wisp_conn_open(kind, peer) >>> 0;
        this.#clients.set(id, new SocketClient(this, id, socket, info));
        this.#run();
        this.#tick();
    }

    /**
     * Stop as the native engine's shutdown() does: no new connections, idle
     * ones close, the rest get `ms` (default drain_timeout), then all close.
     */
    async shutdown(ms = this.config.drain_timeout): Promise<void> {
        // each close() leaves the set at once: a Set's loop takes that
        for (const close of this.#servers) void close();
        this.#x.wisp_stop(1);
        this.#run();
        const end = performance.now() + ms;
        while (this.#clients.size && performance.now() < end) await sleep(100);
        this.#x.wisp_stop(2);
        this.#run();
        clearInterval(this.#metricsTimer);
    }

    // ---- from the clients

    /** A port's message: DATA payloads stay here, the rest goes to the engine. */
    fromPort(c: PortClient, buf: ArrayBuffer): void {
        const x = this.#x;
        const all = new Uint8Array(buf);
        const data = c.raw
            ? all
            : all[0] === DATA
              ? all.subarray(5)
              : undefined;
        if (data && (c.raw || all.byteLength >= 5)) {
            const sid = c.raw ? 0 : new DataView(buf).getUint32(1, true);
            const r = x.wisp_conn_data(c.id, sid, data.byteLength) >>> 0;
            if (r !== 1) {
                if (r !== 0) this.#toTarget(c, r, data);
                this.#run();
                return;
            }
        }
        x.wisp_conn_input(c.id, this.#put(all));
        this.#run();
    }

    /** A socket's bytes; returns how long to wait before reading more (upload_rate_per_ip). */
    fromSocket(c: SocketClient, chunk: Uint8Array): number {
        this.#x.wisp_conn_input(c.id, this.#put(chunk));
        const wait = this.#x.wisp_delay();
        this.#run();
        return wait;
    }

    closed(c: Client): void {
        if (this.#clients.get(c.id) !== c) return;
        this.#clients.delete(c.id);
        this.#x.wisp_conn_closed(c.id);
        this.#run();
    }

    // ---- from the targets

    opened(t: Target, remote: string): number {
        const r = this.#x.wisp_target_opened(t.handle, this.#putText(remote));
        this.#run();
        return r;
    }

    handshake(t: Target, bytes: Bytes): number {
        const r = this.#x.wisp_target_input(t.handle, this.#put(bytes));
        this.#run();
        return r;
    }

    /** `n` bytes read: their headers' length (head), | 1 << 8 for the bulk lane, 0x10000 = drop. */
    down(t: Target, n: number): number {
        return this.#x.wisp_target_down(t.handle, n) >>> 0;
    }

    /** The headers down() made; read before the next engine call. */
    head(len: number): Uint8Array {
        const p = this.#x.wisp_head() >>> 0;
        return this.#mem().subarray(p, p + len);
    }

    /** Milliseconds to wait, after down() (download_rate). */
    delay(): number {
        return this.#x.wisp_delay();
    }

    pace(t: Target, n: number): number {
        return this.#x.wisp_target_pace(t.handle, n);
    }

    written(t: Target, packets: number, bytes: number): void {
        this.#x.wisp_target_written(t.handle, packets, bytes);
        this.#run();
    }

    waiting(t: Target, waiting: boolean): void {
        this.#x.wisp_target_waiting(t.handle, +waiting);
        this.#run();
    }

    failed(t: Target, reason: number, timedOut: boolean): void {
        this.#x.wisp_target_failed(t.handle, reason, +timedOut);
        this.#run();
    }

    ended(t: Target, reason: number): void {
        this.#x.wisp_target_closed(t.handle, reason);
        this.#run();
    }

    dnsAnswer(datagram: Uint8Array): void {
        this.#x.wisp_dns_answer(this.#put(datagram));
        this.#run();
    }

    // ---- the boundary

    /** Memory as bytes: a grown memory has a new buffer, and views of the old one are empty. */
    #mem(): Uint8Array {
        if (this.#u8.byteLength === 0)
            this.#u8 = new Uint8Array(this.#x.memory.buffer);
        return this.#u8;
    }

    /** Bytes into the engine's input; their length. */
    #put(b: Uint8Array): number {
        const p = this.#x.wisp_buf(b.byteLength) >>> 0;
        this.#mem().set(b, p);
        return b.byteLength;
    }

    #putText(s: string): number {
        const max = s.length * 3;
        const p = this.#x.wisp_buf(max) >>> 0;
        return encoder.encodeInto(s, this.#mem().subarray(p, p + max)).written;
    }

    #tick(): void {
        this.#ticking ??= setInterval(() => {
            const left = this.#x.wisp_tick();
            this.#run();
            if (left) return;
            clearInterval(this.#ticking);
            this.#ticking = undefined;
        }, TICK_MS);
    }

    #toTarget(c: Client, handle: number, b: Bytes): void {
        c.up += b.byteLength;
        const t = this.targets.get(handle);
        if (t) return t.push(b);
        const early = this.#early.get(handle);
        if (early) early.push(b);
        else this.#early.set(handle, [b]);
    }

    /** Carry out the last call's commands; the TEXT, if any. */
    #run(): string | undefined {
        const len = this.#x.wisp_out_len() >>> 0;
        if (!len) return;
        const p = this.#x.wisp_out() >>> 0;
        // a copy: what a command starts may call the engine, and every call rewrites the outbox
        const out = this.#mem().slice(p, p + len);
        const view = new DataView(out.buffer);
        let text: string | undefined;
        for (let at = 0; at < len;) {
            const op = out[at]!;
            const conn = view.getUint32(at + 1, true);
            const id = view.getUint32(at + 5, true);
            const n = view.getUint32(at + 9, true);
            const body = out.subarray(at + 13, at + 13 + n);
            at += 13 + n;
            if (op === TEXT) text = decoder.decode(body);
            else this.#command(op, conn, id, body);
        }
        return text;
    }

    #command(op: number, conn: number, id: number, body: Bytes): void {
        const c = this.#clients.get(conn);
        switch (op) {
            case SEND:
                return c?.send(body, id);
            case OPEN:
                return c && this.#open(c, id, body);
            case WRITE:
                return c && this.#toTarget(c, id, body);
            case CLOSE_TARGET:
                return this.#closeTarget(c, id, body[0]!);
            case CLOSE_CONN:
                return c?.end(body[0]! | (body[1]! << 8));
            case LOG:
                return console[LOG_LEVELS[body[0]!] ?? "info"](
                    "[wisp]",
                    decoder.decode(body.subarray(1)),
                );
            case DNS:
                return this.#dns[id]?.send(body);
            case MODE:
                if (c) c.raw = body[0] === 1;
                return;
            case HANDSHAKE:
                return this.targets.get(id)?.first(body);
        }
    }

    #open(c: Client, handle: number, body: Bytes): void {
        const port = body[1]! | (body[2]! << 8);
        const flags = body[3]!;
        const host = decoder.decode(body.subarray(4));
        const t =
            body[0] === UDP
                ? new UdpTarget(this, handle, c)
                : new TcpTarget(this, handle, c);
        this.targets.set(handle, t);
        for (const b of this.#early.get(handle) ?? []) t.push(b);
        this.#early.delete(handle);
        void t.open(flags & OPEN_ADDRS ? host.split(" ") : [host], port, flags);
    }

    #closeTarget(c: Client | undefined, handle: number, how: number): void {
        const t = this.targets.get(handle);
        if (t) {
            // 2: the stream connects again, and its client bytes go along
            if (how === 2) this.#early.set(handle, t.take());
            return t.close(how !== 0);
        }
        // a stream that ends before its target opened: its bytes go nowhere
        for (const b of this.#early.get(handle) ?? [])
            c?.uploaded(b.byteLength);
        this.#early.delete(handle);
    }
}

async function instantiate(
    source: EngineSource,
    imports: WebAssembly.Imports,
): Promise<WebAssembly.Instance> {
    if (source instanceof WebAssembly.Module)
        return WebAssembly.instantiate(source, imports);
    const got = await (typeof source === "string" || source instanceof URL
        ? fetch(source)
        : source);
    // streaming compiles while the bytes arrive; it needs application/wasm
    if (got instanceof Response)
        return (await WebAssembly.instantiateStreaming(got, imports)).instance;
    return (await WebAssembly.instantiate(got, imports)).instance;
}
