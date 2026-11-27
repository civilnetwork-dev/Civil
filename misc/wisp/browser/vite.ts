/**
 * A Vite-built site as an Isolated Web App: after `vite build`, one Signed
 * Web Bundle (.swbn) with the site, the Wisp engine (/_wisp/wisp.wasm and
 * its worker, /_wisp/worker.js) and the manifest. Chrome installs the
 * file: in developer mode (chrome://web-app-internals, or
 * --install-isolated-web-app-from-file), or by enterprise policy.
 *
 * An IWA's pages run under a fixed CSP, so each page is fixed up for it
 * (csp.ts): inline scripts move to files of their own, and a default
 * Trusted Types policy loads first.
 */
import { createHash, generateKeyPairSync } from "node:crypto";
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { lookup } from "mrmime";
import { rolldown } from "rolldown";
import type { Plugin } from "vite";
import { BundleBuilder } from "wbn";
import {
    NodeCryptoSigningStrategy,
    parsePemKey,
    SignedWebBundle,
} from "wbn-sign";

import {
    externalizeScripts,
    INLINE_PATH,
    TRUSTED_TYPES_PATH,
    TRUSTED_TYPES_SOURCE,
} from "./csp";

const here = dirname(fileURLToPath(import.meta.url));
const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** Requests to `serve` go to this origin: pages see the paths, not the host. */
const ORIGIN = "https://iwa.invalid";
/** Made when no key is given: its bundle ID is this machine's only. */
const DEV_KEY = ".iwa-dev-key.pem";

export interface IwaManifest {
    name: string;
    short_name?: string;
    description?: string;
    /** the app's version: Chrome updates an installed app to a higher one */
    version: string;
    start_url?: string;
    icons: { src: string; sizes: string; type?: string; purpose?: string }[];
    [field: string]: unknown;
}

export interface IwaOptions {
    manifest: IwaManifest;
    /** folders as they are, under URL path `at` (default `/`) */
    dirs?: { dir: string; at?: string }[];
    /** URL paths `serve` answers: the pages to render, and other files */
    routes?: string[];
    serve?: (request: Request) => Response | Promise<Response>;
    /** files by URL path */
    files?: Record<string, string | Uint8Array>;
    /** paths left out (default: source maps) */
    skip?: RegExp;
    /** the engine module (default: wisp.wasm beside this file, `bun run build:wisp-browser`) */
    wasm?: string;
    /** the bundle (default dist/app.swbn) */
    out?: string;
    /** an Ed25519 private key, PEM (default: IWA_SIGNING_KEY, else a development key) */
    key?: string;
}

interface Entry {
    body: Uint8Array;
    type: string;
}

type Files = Map<string, Entry>;

function add(
    files: Files,
    path: string,
    body: string | Uint8Array,
    type?: string,
): void {
    files.set(path, {
        body: typeof body === "string" ? encoder.encode(body) : body,
        // a path without an extension is a page
        type:
            type ??
            lookup(path) ??
            (/\.[^/]*$/.test(path)
                ? "application/octet-stream"
                : "text/html; charset=utf-8"),
    });
}

function addDir(files: Files, dir: string, at: string, skip: RegExp): void {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const path = `${at.replace(/\/?$/, "/")}${e.name}`;
        if (skip.test(path)) continue;
        if (e.isDirectory()) addDir(files, join(dir, e.name), path, skip);
        else add(files, path, readFileSync(join(dir, e.name)));
    }
}

async function addRoutes(files: Files, o: IwaOptions): Promise<void> {
    for (const path of o.routes ?? []) {
        const r = await o.serve!(new Request(new URL(path, ORIGIN)));
        if (!r.ok) throw new Error(`iwa: ${path} answered ${r.status}`);
        const type = r.headers.get("content-type") ?? undefined;
        add(files, path, new Uint8Array(await r.arrayBuffer()), type);
    }
}

/** The engine's worker, worker.ts and what it imports, as one module. */
async function workerModule(): Promise<string> {
    const bundle = await rolldown({
        input: join(here, "worker.ts"),
        platform: "browser",
    });
    const { output } = await bundle.generate({ format: "es", minify: true });
    await bundle.close();
    return output[0].code;
}

/** Every page, for the CSP: its inline scripts become files. */
async function fixPages(files: Files): Promise<number> {
    let moved = 0;
    const pages = [...files].filter(([, f]) => f.type.startsWith("text/html"));
    for (const [, page] of pages) {
        const html = await externalizeScripts(
            decoder.decode(page.body),
            code => {
                const key = createHash("sha256")
                    .update(code)
                    .digest("hex")
                    .slice(0, 32);
                add(files, `${INLINE_PATH}${key}.js`, code, "text/javascript");
                moved++;
                return key;
            },
            // hydration walks the whole document: no element of ours goes in
            { tag: false },
        );
        page.body = encoder.encode(html);
        // the CSP refuses handlers in attributes too; they cannot move
        if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(html))
            console.warn(
                "[iwa] a page has inline event handlers: the CSP refuses them",
            );
    }
    return moved;
}

function manifest(m: IwaManifest): string {
    return JSON.stringify({
        id: "/",
        scope: "/",
        start_url: "/",
        display: "standalone",
        ...m,
        // the engine's sockets, TCP and UDP. Private and loopback addresses also
        // take "local-network" and "loopback-network" (and the user's leave):
        // an app whose engine options allow them (allow_private, allow_loopback)
        // adds them here
        permissions_policy: {
            "cross-origin-isolated": ["self"],
            "direct-sockets": ["self"],
            ...(m.permissions_policy as object | undefined),
        },
    });
}

function signingKey(o: IwaOptions, root: string): string {
    const pem = o.key ?? process.env.IWA_SIGNING_KEY;
    if (pem) return pem;
    const file = resolve(root, DEV_KEY);
    if (!existsSync(file)) {
        const { privateKey } = generateKeyPairSync("ed25519");
        writeFileSync(
            file,
            privateKey.export({ type: "pkcs8", format: "pem" }),
            { mode: 0o600 },
        );
    }
    console.warn(
        `[iwa] no IWA_SIGNING_KEY: signed with the development key in ${DEV_KEY}`,
    );
    return readFileSync(file, "utf8");
}

/** The bundle: its file, its Web Bundle ID (the app's origin), its size. */
export async function packIwa(
    o: IwaOptions,
    root = process.cwd(),
): Promise<{ file: string; id: string; bytes: number }> {
    const files: Files = new Map();
    const skip = o.skip ?? /\.map$/;
    for (const { dir, at = "/" } of o.dirs ?? [])
        addDir(files, resolve(root, dir), at, skip);
    await addRoutes(files, o);
    for (const [path, body] of Object.entries(o.files ?? {}))
        add(files, path, body);
    add(
        files,
        "/_wisp/wisp.wasm",
        readFileSync(o.wasm ?? join(here, "wisp.wasm")),
    );
    add(files, "/_wisp/worker.js", await workerModule(), "text/javascript");
    add(files, TRUSTED_TYPES_PATH, TRUSTED_TYPES_SOURCE, "text/javascript");
    const moved = await fixPages(files);
    add(files, "/.well-known/manifest.webmanifest", manifest(o.manifest));

    const builder = new BundleBuilder();
    for (const [path, f] of [...files].toSorted(([a], [b]) => (a < b ? -1 : 1)))
        builder.addExchange(
            path.slice(1),
            200,
            { "Content-Type": f.type },
            f.body,
        );
    const signed = await SignedWebBundle.fromWebBundle(builder.createBundle(), [
        new NodeCryptoSigningStrategy(parsePemKey(signingKey(o, root))),
    ]);
    const bytes = signed.getSignedWebBundleBytes();
    const file = resolve(root, o.out ?? "dist/app.swbn");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    const id = signed.getWebBundleId();
    console.info(
        `[iwa] ${file}: ${files.size} files, ${moved} inline scripts moved, ${(bytes.byteLength / 2 ** 20).toFixed(1)} MiB, isolated-app://${id}/`,
    );
    return { file, id, bytes: bytes.byteLength };
}

/** The Vite plugin: packs the app once every environment is built. */
export function isolatedWebApp(options: IwaOptions): Plugin {
    return {
        name: "wisp-isolated-web-app",
        apply: "build",
        buildApp: {
            order: "post",
            async handler(builder) {
                for (const env of Object.values(builder.environments))
                    if (!env.isBuilt) await builder.build(env);
                await packIwa(options, builder.config.root);
            },
        },
    };
}
