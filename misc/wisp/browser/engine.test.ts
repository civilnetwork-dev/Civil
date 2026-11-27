import { createSocket } from "node:dgram";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import {
    wispSocket,
    wispStreams,
    type Connect,
    type WispStreams,
} from "./client";
import { WispEngine } from "./engine";
import { installNodeSockets } from "./nodeSockets";

// The module is built locally (`bun run build:wisp-browser`, a Rust toolchain
// with the wasm32 target) and gitignored, as the native addon is.
const WASM = fileURLToPath(new URL("./wisp.wasm", import.meta.url));
const built = existsSync(WASM);

const [CONNECT, DATA, CONTINUE, CLOSE, INFO] = [1, 2, 3, 4, 5];
const encoder = new TextEncoder();
const decoder = new TextDecoder();

interface Packet {
    type: number;
    sid: number;
    payload: Uint8Array;
}

function packet(
    type: number,
    sid: number,
    payload: ArrayLike<number> = [],
): Uint8Array {
    const p = new Uint8Array(5 + payload.length);
    p[0] = type;
    new DataView(p.buffer).setUint32(1, sid, true);
    p.set(payload, 5);
    return p;
}

function connectPacket(
    sid: number,
    host: string,
    port: number,
    udp = false,
): Uint8Array {
    return packet(CONNECT, sid, [
        udp ? 2 : 1,
        port & 0xff,
        port >> 8,
        ...encoder.encode(host),
    ]);
}

const u32 = (b: Uint8Array) =>
    new DataView(b.buffer, b.byteOffset).getUint32(0, true);

/** The byte at `i` of the test pattern. */
const patternAt = (i: number) => (i * 7 + (i >> 11)) & 0xff;

function pattern(from: number, n: number): Uint8Array {
    return Uint8Array.from({ length: n }, (_, i) => patternAt(from + i));
}

function concat(parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.byteLength;
    }
    return out;
}

/** A Wisp client that keeps every packet it got. */
class WispTestClient {
    readonly seen: Packet[] = [];
    closed = false;
    readonly #w: WritableStreamDefaultWriter<Uint8Array>;
    #wake: (() => void)[] = [];

    constructor(s: WispStreams) {
        this.#w = s.write.getWriter();
        void this.#pump(s.read.getReader());
    }

    async #pump(r: ReadableStreamDefaultReader<ArrayBuffer>): Promise<void> {
        for (;;) {
            const { value, done } = await r.read();
            if (done) break;
            const all = new Uint8Array(value);
            this.seen.push({
                type: all[0]!,
                sid: u32(all.subarray(1)),
                payload: all.subarray(5),
            });
            for (const w of this.#wake.splice(0)) w();
        }
        this.closed = true;
        for (const w of this.#wake.splice(0)) w();
    }

    send(p: Uint8Array): Promise<void> {
        return this.#w.write(p);
    }

    /** The first packet from `from` on that matches. */
    async until(match: (p: Packet) => boolean, from = 0): Promise<Packet> {
        for (let i = from; ;) {
            for (; i < this.seen.length; i++)
                if (match(this.seen[i]!)) return this.seen[i]!;
            if (this.closed) throw new Error("the connection closed");
            await new Promise<void>(r => this.#wake.push(r));
        }
    }

    /** A stream's DATA until its CLOSE, and the close reason. */
    async stream(sid: number): Promise<{ bytes: Uint8Array; reason: number }> {
        const end = await this.until(p => p.type === CLOSE && p.sid === sid);
        const parts = this.seen.filter(p => p.type === DATA && p.sid === sid);
        return {
            bytes: concat(parts.map(p => p.payload)),
            reason: end.payload[0]!,
        };
    }

    /** `n` DATA bytes of a stream that stays open. */
    async data(sid: number, n: number): Promise<Uint8Array> {
        let got = 0;
        await this.until(
            p =>
                p.type === DATA &&
                p.sid === sid &&
                (got += p.payload.byteLength) >= n,
        );
        return concat(
            this.seen
                .filter(p => p.type === DATA && p.sid === sid)
                .map(p => p.payload),
        );
    }
}

/** A `ws` WebSocket as the streams wispStreams gives. */
function wsStreams(ws: WebSocket): WispStreams {
    const open = new Promise(r => ws.once("open", r));
    return {
        read: new ReadableStream<ArrayBuffer>({
            start(c) {
                ws.on("message", (d: Buffer) =>
                    c.enqueue(new Uint8Array(d).buffer),
                );
                ws.once("close", () => c.close());
            },
        }),
        write: new WritableStream<Uint8Array>({
            async write(b) {
                await open;
                ws.send(b);
            },
        }),
    };
}

function listen(server: Server): Promise<number> {
    return new Promise(r =>
        server.listen(0, "127.0.0.1", () =>
            r((server.address() as AddressInfo).port),
        ),
    );
}

let engine: WispEngine;
let connect: Connect;
const servers: { close(): unknown }[] = [];
const ports = { echo: 0, download: 0, udp: 0, closed: 0 };
const DOWNLOAD = 8 << 20;

async function startServers(): Promise<void> {
    const echo = createServer(s => s.pipe(s));
    const download = createServer(s => s.end(pattern(0, DOWNLOAD)));
    const gone = createServer();
    servers.push(echo, download);
    [ports.echo, ports.download, ports.closed] = await Promise.all([
        listen(echo),
        listen(download),
        listen(gone),
    ]);
    gone.close();
    const udp = createSocket("udp4");
    udp.on("message", (m, r) => udp.send(m, r.port, r.address));
    await new Promise<void>(r => udp.bind(0, "127.0.0.1", r));
    ports.udp = udp.address().port;
    servers.push(udp);
}

/** A v1 client, past the server's first CONTINUE. */
async function v1Client(): Promise<WispTestClient> {
    const c = new WispTestClient(wispStreams(connect));
    await c.until(p => p.type === CONTINUE && p.sid === 0);
    return c;
}

/** A 2 MiB upload through an echo, as fast as the credit allows. */
async function uploadWithinCredit(): Promise<void> {
    const c = await v1Client();
    await c.send(connectPacket(1, "127.0.0.1", ports.echo));
    const [total, chunk] = [2 << 20, 16 << 10];
    let [sent, credit, next] = [0, 128, 0];
    while (sent < total) {
        if (credit === 0) {
            const grant = await c.until(
                p => p.type === CONTINUE && p.sid === 1,
                next,
            );
            next = c.seen.indexOf(grant) + 1;
            credit = u32(grant.payload);
            continue;
        }
        await c.send(packet(DATA, 1, pattern(sent, chunk)));
        [sent, credit] = [sent + chunk, credit - 1];
    }
    const back = await c.data(1, total);
    expect(back.every((b, i) => b === patternAt(i))).toBe(true);
    expect(c.seen.some(p => p.type === CLOSE)).toBe(false);
}

/** Wisp over a real WebSocket on one listener, Prometheus text on another. */
async function listenersServe(): Promise<void> {
    const wisp = await engine.listen({ host: "127.0.0.1" });
    const metrics = await engine.listen({ host: "127.0.0.1", metrics: true });
    const ws = new WebSocket(`ws://127.0.0.1:${wisp.port}/`);
    const c = new WispTestClient(wsStreams(ws));
    await c.until(p => p.type === CONTINUE && p.sid === 0);
    await c.send(connectPacket(1, "127.0.0.1", ports.echo));
    await c.send(packet(DATA, 1, encoder.encode("over tcp")));
    expect(decoder.decode(await c.data(1, 8))).toBe("over tcp");
    ws.close();
    const plain = await fetch(`http://127.0.0.1:${wisp.port}/`);
    expect(await plain.text()).toBe("Wisp server\n");
    const text = await (
        await fetch(`http://127.0.0.1:${metrics.port}/metrics`)
    ).text();
    expect(text).toContain("wisp_");
    expect(engine.metrics()).toContain("wisp_");
    await Promise.all([wisp.close(), metrics.close()]);
}

beforeAll(async () => {
    if (!built) return;
    installNodeSockets();
    engine = await WispEngine.load(readFileSync(WASM), {
        allow_loopback: true,
    });
    connect = (meta = {}) => {
        const { port1, port2 } = new MessageChannel();
        engine.accept(port2, meta);
        return port1;
    };
    await startServers();
});

afterAll(async () => {
    for (const s of servers) s.close();
    await engine?.shutdown(0);
});

describe.skipIf(!built)(
    "the browser Wisp engine's streams, on Node's sockets",
    () => {
        it("relays a v1 stream to a TCP echo", async () => {
            const c = new WispTestClient(wispStreams(connect));
            const first = await c.until(() => true);
            expect([first.type, first.sid, u32(first.payload)]).toEqual([
                CONTINUE,
                0,
                128,
            ]);
            await c.send(connectPacket(1, "127.0.0.1", ports.echo));
            await c.send(packet(DATA, 1, encoder.encode("hello")));
            expect(decoder.decode(await c.data(1, 5))).toBe("hello");
            await c.send(packet(CLOSE, 1, [0x02]));
        });

        it(
            "carries a long download whole and in order",
            { timeout: 20_000 },
            async () => {
                const c = await v1Client();
                await c.send(connectPacket(1, "127.0.0.1", ports.download));
                const { bytes, reason } = await c.stream(1);
                expect(reason).toBe(0x02);
                expect(bytes.byteLength).toBe(DOWNLOAD);
                expect(bytes.every((b, i) => b === patternAt(i))).toBe(true);
            },
        );

        it(
            "keeps a long upload within the credit it gets",
            { timeout: 20_000 },
            uploadWithinCredit,
        );

        it("relays UDP datagrams", async () => {
            const c = await v1Client();
            await c.send(connectPacket(3, "127.0.0.1", ports.udp, true));
            await c.send(packet(DATA, 3, encoder.encode("dgram")));
            expect(decoder.decode(await c.data(3, 5))).toBe("dgram");
        });
    },
);

describe.skipIf(!built)(
    "the browser Wisp engine's protocol and clients",
    () => {
        it("speaks version 2 when the client names a protocol", async () => {
            const c = new WispTestClient(
                wispStreams(connect, { protocol: "wisp-v2" }),
            );
            const info = await c.until(() => true);
            expect([info.type, info.payload[0]]).toEqual([INFO, 2]);
            await c.send(packet(INFO, 0, [2, 0]));
            await c.until(p => p.type === CONTINUE && p.sid === 0);
        });

        it("refuses blocked hosts and maps a refused connect", async () => {
            engine.configure({
                allow_loopback: true,
                block_host: ["blocked.example"],
            });
            const c = await v1Client();
            await c.send(connectPacket(1, "blocked.example", 80));
            expect((await c.stream(1)).reason).toBe(0x48);
            await c.send(connectPacket(2, "127.0.0.1", ports.closed));
            expect((await c.stream(2)).reason).toBe(0x44);
            engine.configure({ allow_loopback: true });
        });

        it("gives libcurl a wsproxy socket per connection", async () => {
            const Socket = wispSocket(connect);
            const ws = new Socket(`ws://app/wisp/127.0.0.1:${ports.echo}`);
            const echoed = new Promise<ArrayBuffer>(r => {
                ws.onmessage = e => r((e as MessageEvent<ArrayBuffer>).data);
            });
            ws.onopen = () => ws.send(encoder.encode("ping"));
            expect(decoder.decode(await echoed)).toBe("ping");
            const closed = new Promise<number>(r => {
                ws.onclose = e => r((e as CloseEvent).code);
            });
            ws.close();
            expect(await closed).toBe(1000);
        });

        it(
            "serves Wisp, a plain answer and metrics on TCP listeners",
            listenersServe,
        );
    },
);
