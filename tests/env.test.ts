import { execFile } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * run.ts loads .env.schema before anything else (varlock/auto-load), so the
 * schema is the difference between "the server tells you which variable is
 * missing" and "the server dies somewhere inside a database driver". Worth
 * pinning, because nobody exercises it deliberately until a deploy goes wrong.
 */

const ROOT = resolve(import.meta.dirname, "..");
const CLI = join(ROOT, "node_modules/varlock/bin/cli.js");
const SCHEMA = ".env.schema";

const VALID = {
    DATABASE_URL: "postgresql://u:p@localhost:5432/db",
    REDIS_URL: "redis://localhost:6379",
    BETTER_AUTH_SECRET: "x".repeat(32),
    PATREON_CLIENT_ID: "id",
    PATREON_CLIENT_SECRET: "secret",
    IBOSS_SECURITY_KEY: "key",
};

// A copy of the schema alone, so a developer's own .env and .env.local stay
// out of it.
let dir: string;
beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "civil-env-"));
    copyFileSync(join(ROOT, SCHEMA), join(dir, SCHEMA));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Varlock's verdict on `env`, and what it printed. */
async function load(
    env: Record<string, string>,
): Promise<{ ok: boolean; output: string }> {
    try {
        await promisify(execFile)(
            process.execPath,
            [CLI, "load", "--path", dir],
            {
                // Not process.env: Varlock already injected this run's values.
                // Windows needs SystemRoot to start a process at all.
                env: {
                    PATH: process.env.PATH ?? "",
                    SystemRoot: process.env.SystemRoot ?? "",
                    ...env,
                },
                encoding: "utf8",
            },
        );
        return { ok: true, output: "" };
    } catch (error) {
        const { stdout, stderr } = error as { stdout: string; stderr: string };
        return { ok: false, output: `${stdout}${stderr}` };
    }
}

// Each case starts the Varlock CLI, which takes seconds while the rest of the
// suite loads the machine.
describe.concurrent(".env.schema", { timeout: 30_000 }, () => {
    it("accepts a complete development environment", async () => {
        expect((await load(VALID)).ok).toBe(true);
    });

    it("names every missing required variable at once", async () => {
        const { DATABASE_URL: _db, REDIS_URL: _redis, ...rest } = VALID;
        const result = await load(rest);
        expect(result.ok).toBe(false);
        expect(result.output).toContain("DATABASE_URL");
        expect(result.output).toContain("REDIS_URL");
    });

    it("rejects an auth secret shorter than 32 characters", async () => {
        const result = await load({ ...VALID, BETTER_AUTH_SECRET: "tooshort" });
        expect(result.ok).toBe(false);
        expect(result.output).toContain("BETTER_AUTH_SECRET");
    });

    it("requires a PostHog token, and only in production", async () => {
        const production = { ...VALID, APP_ENV: "production" };
        const [missing, token, wrong] = await Promise.all([
            load(production),
            load({ ...production, PUBLIC_POSTHOG_KEY: "phc_x" }),
            load({ ...production, PUBLIC_POSTHOG_KEY: "not-a-token" }),
        ]);
        expect(missing.output).toContain("PUBLIC_POSTHOG_KEY");
        expect(token.ok).toBe(true);
        expect(wrong.ok).toBe(false);
    });
});
