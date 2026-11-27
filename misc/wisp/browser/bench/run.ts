/**
 * The browser engine against the native one, on this machine:
 * `bun misc/wisp/browser/bench/run.ts [seconds]`. Both serve Wisp on
 * loopback: the native engine (../../bench/serve.ts, `bun run
 * build:wisp-native`) and the browser engine (`bun run build:wisp-browser`)
 * in headless Chrome 158 or later (CHROME=path), as an Isolated Web App on
 * Direct Sockets (page.ts). One load generator (load.ts) drives each in turn.
 * Prints one JSON object.
 */
import { connect } from "node:net";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

import { rolldown } from "rolldown";

import { evaluate, launch, openApp } from "../chrome";
import { packIwa } from "../vite";

const here = import.meta.dirname;
const seconds = process.argv[2] ?? "5";
const CASES = [
    ["download", 1, 1],
    ["download", 10, 10],
    ["rr", 1, 1],
    ["rr", 10, 10],
] as const;
const NATIVE = 9441;
/** A plain square PNG: an Isolated Web App installs only with an icon. */
function icon(size = 256): Buffer {
    const chunk = (type: string, data: Buffer) => {
        const body = Buffer.concat([Buffer.from(type), data]);
        const head = Buffer.alloc(4);
        head.writeUInt32BE(data.length);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(Bun.hash.crc32(body) >>> 0);
        return Buffer.concat([head, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr.set([8, 2], 8); // 8-bit RGB
    const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0x40)]);
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk("IHDR", ihdr),
        chunk(
            "IDAT",
            deflateSync(Buffer.concat(Array<Buffer>(size).fill(row))),
        ),
        chunk("IEND", Buffer.alloc(0)),
    ]);
}

/** The bench app; its Web Bundle ID. */
async function benchApp(): Promise<{ id: string; file: string }> {
    const bundle = await rolldown({
        input: join(here, "page.ts"),
        platform: "browser",
    });
    const { output } = await bundle.generate({ format: "es", minify: true });
    const html = `<!doctype html><meta charset="utf-8"><title>bench</title><script src="/_iwa/trusted-types.js"></script><script type="module" src="/bench.js"></script>`;
    return packIwa(
        {
            manifest: {
                name: "Wisp bench",
                version: "1.0.0",
                icons: [
                    { src: "/icon.png", sizes: "256x256", type: "image/png" },
                ],
                // the engine's targets and its port are on loopback
                permissions_policy: { "loopback-network": ["self"] },
            },
            files: {
                "/": html,
                "/bench.js": output[0].code,
                "/icon.png": icon(),
            },
            out: join(here, "bench.swbn"),
        },
        here,
    );
}

function listening(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const deadline = Date.now() + 30_000;
        const tryOnce = () => {
            const s = connect(
                port,
                "127.0.0.1",
                () => (s.destroy(), resolve()),
            );
            s.on("error", () =>
                Date.now() > deadline
                    ? reject(new Error(`nothing on ${port}`))
                    : setTimeout(tryOnce, 200),
            );
        };
        tryOnce();
    });
}

/** The browser engine in headless Chrome, listening: its port; stop() ends it. */
async function browserEngine(): Promise<{
    port: number;
    stop(): Promise<void>;
}> {
    const app = await benchApp();
    const chrome = await launch(app.file);
    // the targets are on loopback: Local Network Access asks first, and headless Chrome cannot
    const session = await openApp(chrome, app.id, {
        grants: ["loopback-network", "local-network"],
    });
    // the page's title says whether the engine listens, and where, or why not
    const title = async () =>
        session
            ? String((await evaluate(chrome, session, "document.title")) ?? "")
            : "the app never opened";
    let said = await title();
    for (let i = 0; i < 120 && !/^(listening|failed|the app)/.test(said); i++) {
        await Bun.sleep(250);
        said = await title();
    }
    if (!said.startsWith("listening")) {
        await chrome.stop();
        throw new Error(`the browser engine: ${said || "no answer"}`);
    }
    return { port: Number(said.split(" ")[1]), stop: () => chrome.stop() };
}

function load(
    port: number,
    [test, conns, streams]: (typeof CASES)[number],
): { value: number; unit: string } {
    const r = Bun.spawnSync([
        "bun",
        join(here, "load.ts"),
        String(port),
        test,
        String(conns),
        String(streams),
        seconds,
    ]);
    return JSON.parse(r.stdout.toString().trim().split("\n").pop()!);
}

const native = Bun.spawn(
    ["bun", join(here, "../../bench/serve.ts"), String(NATIVE), "direct"],
    { stdout: "ignore" },
);
const browser = await browserEngine();
await listening(NATIVE);
const plain = await fetch(`http://127.0.0.1:${browser.port}/`).then(
    r => r.text(),
    String,
);
console.warn(
    `[bench] the browser engine answers a plain GET: ${JSON.stringify(plain)}`,
);
const results = CASES.map(c => {
    const [n, b] = [load(NATIVE, c), load(browser.port, c)];
    return {
        case: c.join(" "),
        unit: n.unit,
        native: n.value,
        browser: b.value,
        ratio: +(b.value / n.value).toFixed(2),
    };
});
await browser.stop();
native.kill();
console.log(JSON.stringify({ seconds: Number(seconds), results }));
