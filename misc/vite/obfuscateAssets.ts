import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSync } from "rolldown/utils";
import type { Plugin } from "vite";

const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;

type ObscuraResult =
    | string
    | { code: string }
    | { getObfuscatedCode(): string };

export type ObfuscateEngine = "obscura" | "obfuscatti" | "obfuscatti-shared";

export type ObfuscateAssetsOptions = {
    assetsDir?: string;
    maxFileBytes?: number;
    /**
     * `obscura-rs` (default) is battle-tested; `obfuscatti` is this repo's
     * Zig port of JSDefender Core 2.12.0 (see misc/obfuscatti/README.md),
     * verified against real code but far newer and not yet proven at
     * obscura-rs's level of real-world use. Opt in explicitly here, or set
     * `OBFUSCATE_ENGINE=obfuscatti` for a one-off build without touching
     * config. Needs `misc/obfuscatti` built first (`cd misc/obfuscatti &&
     * zig build`, using the toolchain and dependency preparation in that
     * README): this throws a clear, actionable error if it isn't,
     * rather than silently falling back, since a silent fallback would
     * mean "I asked for obfuscatti" quietly became "I got obscura-rs".
     * Select `obfuscatti-shared` for one runtime across client modules.
     */
    engine?: ObfuscateEngine;
    /** Only used by the `obfuscatti` engine. Defaults to true. */
    minify?: boolean;
};

function normalizeObscuraResult(result: ObscuraResult): string {
    if (typeof result === "string") return result;
    if ("code" in result) return result.code;
    return result.getObfuscatedCode();
}

type ClientChunk = { fileName: string; code: string };

type ObfuscattiBinding = {
    obfuscate(source: string, options: { minify?: boolean }): string;
    protectSource(
        sources: { sourceCode: string; isModule: true }[],
        config: {
            runtimeInjection: "separateSource";
            runtimeFile: string;
            settings: {
                stringLiterals: true;
                localDeclarations: { nameMangling: "base52" };
            };
        },
    ): Promise<{
        success: boolean;
        jsdRuntime: string | null;
        protectedSources: string[];
        protectionSummary?: { protectionException?: Error };
    }>;
};

const OBFUSCATTI_NODE_PATH = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "obfuscatti",
    "zig-out",
    "lib",
    "obfuscatti.node",
);

let obfuscattiBinding: ObfuscattiBinding | undefined;

function loadObfuscatti(): ObfuscattiBinding {
    if (obfuscattiBinding) return obfuscattiBinding;

    if (!existsSync(OBFUSCATTI_NODE_PATH)) {
        throw new Error(
            `[obfuscate-assets] Obfuscatti selected, but its native binding isn't built: ${OBFUSCATTI_NODE_PATH} not found. ` +
                `Build it first using the toolchain and dependency preparation in misc/obfuscatti/README.md, then run cd misc/obfuscatti && zig build. ` +
                `Or drop engine: "obfuscatti" / OBFUSCATE_ENGINE to use obscura-rs instead.`,
        );
    }

    const require = createRequire(import.meta.url);
    obfuscattiBinding = require(OBFUSCATTI_NODE_PATH) as ObfuscattiBinding;
    return obfuscattiBinding;
}

function parseModule(file: string, code: string) {
    const parsed = parseSync(file, code, { sourceType: "module" });
    const [diagnostic] = parsed.errors;
    if (diagnostic) throw new SyntaxError(`${file}: ${diagnostic.message}`);
    return parsed;
}

async function obfuscateShared(
    chunks: ClientChunk[],
    outDir: string,
    maxFileBytes: number,
) {
    const eligible = chunks.filter(
        chunk => Buffer.byteLength(chunk.code) <= maxFileBytes,
    );
    const first = eligible[0];
    if (!first) return 0;
    const result = await loadObfuscatti().protectSource(
        eligible.map(chunk => ({ sourceCode: chunk.code, isModule: true })),
        {
            runtimeInjection: "separateSource",
            runtimeFile: "obfuscatti-runtime.js",
            settings: {
                stringLiterals: true,
                localDeclarations: { nameMangling: "base52" },
            },
        },
    );
    if (!result.success || result.protectedSources.length !== eligible.length) {
        throw new Error("Obfuscatti failed to protect the client chunks", {
            cause: result.protectionSummary?.protectionException,
        });
    }

    const runtime = result.jsdRuntime
        ? sharedRuntime(result.jsdRuntime, posix.dirname(first.fileName))
        : null;
    const outputs = eligible.map(({ fileName }, index) => {
        const code = result.protectedSources[index];
        // A static import initializes the runtime before any entry or lazy chunk executes.
        const output = runtime
            ? `${runtimeImport(fileName, runtime)}\n${code}`
            : code;
        parseModule(fileName, output);
        return { fileName, code: output };
    });

    if (runtime) await writeFile(join(outDir, runtime.fileName), runtime.code);
    await Promise.all(
        outputs.map(({ fileName, code }) =>
            writeFile(join(outDir, fileName), code),
        ),
    );
    return outputs.length;
}

function sharedRuntime(source: string, dir: string) {
    const declaration = parseModule("obfuscatti-runtime.js", source).program
        .body[0];
    const id =
        declaration?.type === "VariableDeclaration"
            ? declaration.declarations[0]?.id
            : undefined;
    if (id?.type !== "Identifier") {
        throw new Error(
            "Obfuscatti generated a runtime with no shared binding",
        );
    }
    const code = `${source}\nexport { ${id.name} };\n`;
    const hash = createHash("sha256").update(code).digest("hex").slice(0, 16);
    const fileName = posix.join(dir, `obfuscatti-runtime-${hash}.js`);
    return { fileName, code, binding: id.name };
}

function runtimeImport(
    file: string,
    runtime: { fileName: string; binding: string },
) {
    const path = posix.relative(posix.dirname(file), runtime.fileName);
    const specifier = path.startsWith("../") ? path : `./${path}`;
    return `import { ${runtime.binding} } from ${JSON.stringify(specifier)};`;
}

async function obfuscateCode(
    file: string,
    source: string,
    engine: ObfuscateEngine,
    minify: boolean | undefined,
): Promise<string> {
    if (engine === "obfuscatti") {
        const binding = loadObfuscatti();
        if (minify !== false) {
            try {
                const code = binding.obfuscate(source, { minify: true });
                parseModule(file, code);
                return code;
            } catch (error) {
                console.warn(
                    "[obfuscate-assets] using formatted output:",
                    file,
                    error,
                );
            }
        }
        return binding.obfuscate(source, { minify: false });
    }

    // Imported lazily, not at module scope: obscura-rs loads its own
    // native binding as an import-time side effect, so a static import
    // here would mean *every* consumer of this file needs obscura-rs's
    // binding available even when they've selected engine: "obfuscatti"
    // and never touch obscura-rs at all.
    const { obfuscate: obfuscateJsWithObscura } = await import("obscura-rs");
    const result = obfuscateJsWithObscura(source) as ObscuraResult;
    return normalizeObscuraResult(result);
}

async function walkJs(dir: string): Promise<string[]> {
    const results: string[] = [];

    try {
        const entries = await readdir(dir, {
            withFileTypes: true,
            encoding: "utf-8",
        });

        await Promise.all(
            entries.map(async entry => {
                const fullPath = join(dir, entry.name);

                if (entry.isDirectory()) {
                    results.push(...(await walkJs(fullPath)));
                    return;
                }

                if (entry.isFile() && extname(entry.name) === ".js") {
                    results.push(fullPath);
                }
            }),
        );
    } catch {
        return results;
    }

    return results;
}

type Outcome = "passed" | "failed" | "skipped";

async function obfuscateFile(
    file: string,
    engine: ObfuscateEngine,
    maxFileBytes: number,
    minify: ObfuscateAssetsOptions["minify"],
): Promise<Outcome> {
    try {
        const { size } = await stat(file);

        if (size > maxFileBytes) return "skipped";

        const source = await readFile(file, "utf-8");
        const obfuscated = await obfuscateCode(file, source, engine, minify);

        await writeFile(file, obfuscated, "utf-8");
        return "passed";
    } catch (error) {
        console.warn("[obfuscate-assets] failed:", file, error);
        return "failed";
    }
}

async function obfuscateAll(
    options: ObfuscateAssetsOptions,
    engine: ObfuscateEngine,
): Promise<void> {
    const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;

    // Resolved once, outside the per-file try/catch below: a missing
    // binding means every file would fail identically, and an
    // explicitly-requested engine silently skipping obfuscation
    // (shipping code the caller believes was obfuscated) is worse
    // than failing the build loudly.
    if (engine === "obfuscatti") {
        loadObfuscatti();
    }

    const assetsDir =
        options.assetsDir ??
        join(process.cwd(), "dist", "client", "_build", "assets");

    const files = await walkJs(assetsDir);

    if (files.length === 0) {
        console.log("[obfuscate-assets] no JS assets found");
        return;
    }

    const counts = { passed: 0, failed: 0, skipped: 0 };

    for (const file of files) {
        const outcome = await obfuscateFile(
            file,
            engine,
            maxFileBytes,
            options.minify,
        );
        counts[outcome]++;
    }

    const { passed, failed, skipped } = counts;
    console.log(
        `[obfuscate-assets] obfuscated ${passed}/${files.length} JS asset files (engine: ${engine})` +
            (skipped
                ? ` (${skipped} skipped: >${Math.round(maxFileBytes / 1024)} kB)`
                : "") +
            (failed ? ` (${failed} errors)` : ""),
    );
}

export function obfuscateAssets(options: ObfuscateAssetsOptions = {}): Plugin {
    let didRun = false;
    const engine =
        options.engine ??
        (process.env.OBFUSCATE_ENGINE as ObfuscateEngine | undefined) ??
        "obscura";
    const sharedBuildKey =
        engine === "obfuscatti-shared" ? randomUUID() : undefined;

    return {
        name: "solidstart-obfuscate-assets",
        apply: "build",
        enforce: "post",

        augmentChunkHash() {
            // Shared protection adds a runtime import after chunk hashing.
            // Cached chunks from another build would import the old runtime.
            if (sharedBuildKey && this.environment.name === "client") {
                return sharedBuildKey;
            }
        },

        async writeBundle(output, bundle) {
            if (
                engine !== "obfuscatti-shared" ||
                this.environment.name !== "client"
            )
                return;
            if (
                output.format !== "es" ||
                !output.dir ||
                options.minify === false
            ) {
                this.error(
                    "obfuscatti-shared requires compact ES module output in a directory",
                );
            }
            const chunks = Object.values(bundle).filter(
                item => item.type === "chunk",
            );
            const passed = await obfuscateShared(
                chunks,
                output.dir,
                options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
            );
            console.log(
                `[obfuscate-assets] obfuscated ${passed}/${chunks.length} JS asset files (engine: ${engine})`,
            );
        },

        async closeBundle() {
            if (didRun || engine === "obfuscatti-shared") return;
            didRun = true;
            await obfuscateAll(options, engine);
        },
    };
}
