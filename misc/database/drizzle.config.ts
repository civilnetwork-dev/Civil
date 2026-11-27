// drizzle-kit loads this file on its own, outside run.ts. The db:* scripts
// set VARLOCK_FILTER=DATABASE_URL so this load resolves and validates only
// that item: the drizzle-studio container gets no other env, and the full
// schema made it exit on the missing server secrets.
import "varlock/auto-load";
import { defineConfig } from "drizzle-kit";
import { ENV } from "varlock/env";

export default defineConfig({
    schema: "./misc/database/schema.ts",
    out: "./misc/database/migrations",
    dialect: "postgresql",
    dbCredentials: {
        url: ENV.DATABASE_URL,
    },
});
