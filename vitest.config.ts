import { resolve } from "node:path";

import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// vm.SourceTextModule (misc/extensionHost/host.ts's dynamic-import resolver,
// for a chrome-extension:// specifier the default loader can't resolve on its
// own) needs this Node flag to exist at all. Set here, before vitest spawns
// its worker pool, rather than requiring `NODE_OPTIONS=--experimental-vm-
// modules` from whoever runs `bun run test`: workers inherit `process.env`
// by default, so setting it this early is enough. Bun's own vm shim doesn't
// need it, but vitest's pool runs its workers under plain Node regardless of
// what invoked the CLI (see misc/extensionHost's own devDependency patch on
// @stacksjs/ts-cache for the same underlying fact, hit for a different
// reason).
const experimentalFlag = "--experimental-vm-modules";
if (!(process.env.NODE_OPTIONS ?? "").includes(experimentalFlag)) {
    process.env.NODE_OPTIONS =
        `${process.env.NODE_OPTIONS ?? ""} ${experimentalFlag}`.trim();
}

/**
 * Placeholder credentials for the test environment.
 *
 * Several modules under test transitively import misc/database/db.ts or
 * cache.ts, which read ENV at module scope. Neither driver actually connects
 * on import (postgres.js is lazy and ioredis is configured with
 * `lazyConnect: true`) so dummy values are enough to let the modules load.
 *
 * Real values in the environment win, so this never silently overrides a
 * deliberately configured test database.
 */
const TEST_ENV_DEFAULTS: Record<string, string> = {
    APP_ENV: "test",
    DATABASE_URL: "postgresql://civil:test@127.0.0.1:5432/civil_test",
    REDIS_URL: "redis://127.0.0.1:6379",
    BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long",
    PATREON_CLIENT_ID: "test-client-id",
    PATREON_CLIENT_SECRET: "test-client-secret",
    IBOSS_SECURITY_KEY: "test-iboss-key",
    // Optional ClassLink stays disabled unless a test configures a mock provider.
    CLASSLINK_ISSUER: "",
    CLASSLINK_CLIENT_ID: "",
    CLASSLINK_CLIENT_SECRET: "",
};

for (const [key, value] of Object.entries(TEST_ENV_DEFAULTS)) {
    process.env[key] ??= value;
}

// Resolves .env.schema once, here: workers inherit the result in process.env,
// and tests/setup.ts initialises ENV from it without running the CLI again.
await import("varlock/auto-load");

/**
 * Deliberately does NOT reuse vite.config.ts.
 *
 * That config runs the TanStack Router codegen and @solidjs/vite-plugin's start
 * mode, neither of which a unit test run needs, and start mode would try to
 * build a server bundle. Only the bare Solid JSX transform is shared, because
 * compiling Solid JSX is the one thing component tests genuinely require.
 */
export default defineConfig({
    plugins: [solid()],
    resolve: {
        conditions: ["solid", "browser"],
        alias: {
            "~": resolve(import.meta.dirname, "src"),
            $config: resolve(import.meta.dirname, "misc/config"),
            $tests: resolve(import.meta.dirname, "tests"),
            "solid-js/web": "@solidjs/web",
            "solid-js/store": "solid-js",
        },
    },
    test: {
        environment: "node",
        include: [
            "tests/**/*.test.ts",
            "tests/**/*.test.tsx",
            "misc/**/*.test.ts",
            "src/**/*.test.ts",
            "src/**/*.test.tsx",
        ],
        setupFiles: ["./tests/setup.ts"],
    },
});
