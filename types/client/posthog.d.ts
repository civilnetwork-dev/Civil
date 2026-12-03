import type { PostHog } from "posthog-js";

declare global {
    /** ISO time `vite build` ran, from `define` in vite.config.ts. */
    const __CIVIL_BUILT_AT__: string;

    interface Window {
        posthog?: PostHog;
    }
}
