import { createServer, type Server } from "node:http";
import {
    createServer as createTcpServer,
    type AddressInfo,
    type Socket,
} from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

// The addon is built locally (`bun run build:wisp-native`) and gitignored, so
// a checkout without it skips this file.
const native = await import("./native/index.js").catch(() => null);
const { frontClient, handOff, wispMeta } = native
    ? await import("./handoff")
    : ({} as typeof import("./handoff"));

/** Every way a client reaches the engine: a node:http server handing upgrades
 *  over (adopt or the bridge), the front door relaying to that server (as
 *  run.ts runs it), and the front door on its own. */
const MODES = ["hand-off", "front door", "direct"] as const;
const bases: Record<(typeof MODES)[number], string> = {
    "hand-off": "",
    "front door": "",
    direct: "",
};

const CONNECT = 1;
const DATA = 2;
const CONTINUE = 3;
const CLOSE = 4;
const INFO = 5;

function packet(type: number, sid: number, payload: Uint8Array): Buffer {
    const b = Buffer.alloc(5 + payload.length);
    b[0] = type;
    b.writeUInt32LE(sid, 1);
    b.set(payload, 5);
    return b;
}

function connectTo(sid: number, port: number, host: string): Buffer {
    const p = Buffer.alloc(3 + host.length);
    p[0] = 1;
    p.writeUInt16LE(port, 1);
    p.write(host, 3);
    return packet(CONNECT, sid, p);
}

type Packet = { type: number; sid: number; payload: Buffer };

/** A WebSocket whose binary messages are read in order, one at a time. */
class Client {
    private queue: Buffer[] = [];
    private waiters: ((b: Buffer) => void)[] = [];
    readonly closed: Promise<void>;
    constructor(readonly ws: WebSocket) {
        this.closed = new Promise(resolve => ws.on("close", () => resolve()));
        ws.on("message", (data: Buffer) => {
            const w = this.waiters.shift();
            if (w) w(data);
            else this.queue.push(data);
        });
    }
    static async open(url: string, protocols?: string[]): Promise<Client> {
        const ws = new WebSocket(url, protocols);
        const c = new Client(ws);
        await new Promise((resolve, reject) => {
            ws.once("open", resolve);
            ws.once("error", reject);
        });
        return c;
    }
    raw(): Promise<Buffer> {
        const b = this.queue.shift();
        return b
            ? Promise.resolve(b)
            : new Promise(resolve => this.waiters.push(resolve));
    }
    async next(): Promise<Packet> {
        const b = await this.raw();
        return { type: b[0]!, sid: b.readUInt32LE(1), payload: b.subarray(5) };
    }
    send(b: Buffer): void {
        this.ws.send(b);
    }
}

let server: Server;
let echo: ReturnType<typeof createTcpServer>;
let echoPort = 0;

beforeAll(async () => {
    if (!native) return;
    native.configure(
        JSON.stringify({
            allow_loopback: true,
            allow_self: true,
            log_level: "error",
            block_host: ["blocked.example"],
        }),
    );
    echo = createTcpServer(s => s.pipe(s));
    await new Promise<void>(r => echo.listen(0, "127.0.0.1", r));
    echoPort = (echo.address() as AddressInfo).port;
    // A plain request answers with the client the server sees.
    server = createServer((req, res) =>
        res.end(frontClient(req.socket) ?? "direct"),
    );
    server.on("upgrade", (req, socket: Socket, head: Buffer) =>
        handOff(
            socket,
            head,
            wispMeta(req, frontClient(socket) ?? "127.0.0.1"),
        ),
    );
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const front = native.listen(
        JSON.stringify({ port: 0, host: "127.0.0.1", forward: port }),
    );
    const direct = native.listen(
        JSON.stringify({ port: 0, host: "127.0.0.1" }),
    );
    bases["hand-off"] = `ws://127.0.0.1:${port}`;
    bases["front door"] = `ws://127.0.0.1:${front}`;
    bases.direct = `ws://127.0.0.1:${direct}`;
});

afterAll(() => {
    server?.close();
    echo?.close();
});

/** Send `total` bytes on stream 1, keeping to the server's credit. */
async function upload(c: Client, total: number): Promise<Buffer> {
    const chunk = Buffer.alloc(16 << 10);
    let credit = 128;
    let sent = 0;
    const got: Buffer[] = [];
    let received = 0;
    while (received < total) {
        while (credit > 0 && sent < total) {
            const n = Math.min(chunk.length, total - sent);
            for (let i = 0; i < n; i++) chunk[i] = (sent + i) & 0xff;
            c.send(packet(DATA, 1, chunk.subarray(0, n)));
            sent += n;
            credit--;
        }
        const p = await c.next();
        if (p.type === CONTINUE) credit = p.payload.readUInt32LE(0);
        else if (p.type === DATA) {
            got.push(Buffer.from(p.payload));
            received += p.payload.length;
        } else throw new Error(`unexpected packet ${p.type}`);
    }
    return Buffer.concat(got);
}

describe.skipIf(!native)("the front door", () => {
    it("relays plain requests and names their client", async () => {
        const http = bases["front door"].replace("ws:", "http:");
        expect(await (await fetch(`${http}/x`)).text()).toBe("127.0.0.1");
        const own = bases["hand-off"].replace("ws:", "http:");
        expect(await (await fetch(`${own}/x`)).text()).toBe("direct");
    });
});

async function v1Echo(base: string) {
    const c = await Client.open(`${base}/wisp/`);
    const first = await c.next();
    expect([first.type, first.sid, first.payload.readUInt32LE(0)]).toEqual([
        CONTINUE,
        0,
        128,
    ]);
    c.send(connectTo(1, echoPort, "127.0.0.1"));
    c.send(packet(DATA, 1, Buffer.from("hello")));
    const p = await c.next();
    expect([p.type, p.sid, p.payload.toString()]).toEqual([DATA, 1, "hello"]);
    c.ws.close();
    await c.closed;
}

async function v2Refusal(base: string) {
    const c = await Client.open(`${base}/wisp/`, ["wisp-v2"]);
    expect(c.ws.protocol).toBe("wisp-v2");
    const info = await c.next();
    expect([info.type, info.payload[0], info.payload[1]]).toEqual([INFO, 2, 0]);
    c.send(packet(INFO, 0, Buffer.from([2, 0])));
    expect((await c.next()).type).toBe(CONTINUE);
    c.send(connectTo(7, 443, "www.blocked.example"));
    const p = await c.next();
    expect([p.type, p.sid, p.payload[0]]).toEqual([CLOSE, 7, 0x48]);
    c.ws.close();
}

describe.skipIf(!native).each(MODES)("native Wisp engine, %s", mode => {
    const base = () => bases[mode];

    it("speaks Wisp v1 and echoes through a TCP stream", () => v1Echo(base()));

    it("answers the v2 handshake and refuses a blocked host", () =>
        v2Refusal(base()));

    it("keeps an upload to its credit and loses nothing", async () => {
        const c = await Client.open(`${base()}/wisp/`);
        await c.next();
        c.send(connectTo(1, echoPort, "127.0.0.1"));
        const total = 3 << 20;
        const back = await upload(c, total);
        expect(back.length).toBe(total);
        expect(back.every((b, i) => b === (i & 0xff))).toBe(true);
        c.ws.close();
    });

    it("carries wsproxy at /wisp/host:port", async () => {
        const c = await Client.open(`${base()}/wisp/127.0.0.1:${echoPort}`);
        c.send(Buffer.from("raw bytes"));
        expect((await c.raw()).toString()).toBe("raw bytes");
        c.ws.close();
    });

    it("counts what it served", () => {
        expect(native!.metrics()).toMatch(/wisp_accepted_total [1-9]/);
    });
});
