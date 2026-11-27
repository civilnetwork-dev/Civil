/**
 * A Wisp load generator for run.ts: `bun load.ts <port> <download|rr>
 * <conns> <streams> [seconds]`, Wisp version 1 over WebSockets, its targets
 * in this process. `download` streams read from a source that never stops;
 * `rr` streams send 64 bytes and wait for their echo. Prints one JSON line:
 * MiB/s, or round trips a second, over `seconds` after one of warmup.
 */
import { createServer, type AddressInfo, type Server } from "node:net";

const [port, test = "download", conns = "1", streams = "1", seconds = "5"] =
    process.argv.slice(2);
const [DATA, CONTINUE, CONNECT] = [2, 3, 1];
const RR = 64;

function listening(server: Server): Promise<number> {
    return new Promise(r =>
        server.listen(0, "127.0.0.1", () =>
            r((server.address() as AddressInfo).port),
        ),
    );
}

const block = Buffer.alloc(64 << 10, 0x61);
const source = createServer(s => {
    s.on("error", () => {});
    const pump = () => {
        while (!s.destroyed && s.write(block));
    };
    s.on("drain", pump);
    pump();
});
const echo = createServer(s => s.on("error", () => {}).pipe(s));

function packet(
    type: number,
    sid: number,
    payload: Uint8Array,
): Uint8Array<ArrayBuffer> {
    const p = new Uint8Array(5 + payload.byteLength);
    p[0] = type;
    new DataView(p.buffer).setUint32(1, sid, true);
    p.set(payload, 5);
    return p;
}

function connect(sid: number, target: number): Uint8Array<ArrayBuffer> {
    return packet(
        CONNECT,
        sid,
        Uint8Array.from([
            1,
            target & 0xff,
            target >> 8,
            ...Buffer.from("127.0.0.1"),
        ]),
    );
}

let [counting, bytes, trips] = [false, 0, 0];
const request = new Uint8Array(RR).fill(0x62);

/** One connection: `streams` streams, all to `target`. */
function connection(target: number, n: number): WebSocket {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
    ws.binaryType = "arraybuffer";
    const owed = new Map<number, number>();
    ws.onmessage = e => {
        const b = new Uint8Array(e.data as ArrayBuffer);
        const sid = b[1]! | (b[2]! << 8) | (b[3]! << 16) | (b[4]! << 24);
        if (b[0] === CONTINUE && sid === 0) {
            for (let s = 1; s <= n; s++) {
                ws.send(connect(s, target));
                if (test === "rr") ws.send(packet(DATA, s, request));
                owed.set(s, RR);
            }
            return;
        }
        if (b[0] !== DATA) return;
        if (counting) bytes += b.byteLength - 5;
        if (test !== "rr") return;
        // a reply may come in pieces: the next request goes once all 64 bytes are back
        const left = owed.get(sid)! - (b.byteLength - 5);
        if (left > 0) return void owed.set(sid, left);
        if (counting) trips++;
        owed.set(sid, RR);
        ws.send(packet(DATA, sid, request));
    };
    return ws;
}

const target = await listening(test === "rr" ? echo : source);
const sockets = Array.from({ length: Number(conns) }, () =>
    connection(target, Number(streams)),
);
await Bun.sleep(1000);
counting = true;
const started = performance.now();
await Bun.sleep(Number(seconds) * 1000);
const elapsed = (performance.now() - started) / 1000;
counting = false;
console.log(
    JSON.stringify({
        test,
        conns: Number(conns),
        streams: Number(streams),
        value:
            test === "rr"
                ? Math.round(trips / elapsed)
                : Math.round(bytes / elapsed / 2 ** 20),
        unit: test === "rr" ? "req/s" : "MiB/s",
    }),
);
for (const ws of sockets) ws.close();
process.exit(0);
