import type { Context } from "hono";
import { type EventMessage, PostHog } from "posthog-node";
import { ENV } from "varlock/env";

import { PRODUCTION_HOST } from "../config/shared/productionHost";
import type { AppEnv } from "../http";

let client: PostHog | undefined;

/**
 * Sends a server event to PostHog, only for a request that reached the
 * production host, so dev servers, tests and forks send nothing. The client
 * is built on the first such event: anywhere else it never exists.
 */
export function captureEvent(c: Context<AppEnv>, message: EventMessage): void {
    const token = ENV.PUBLIC_POSTHOG_KEY;
    if (!token || new URL(c.req.url).host !== PRODUCTION_HOST) return;
    client ??= new PostHog(token, {
        host: "https://us.i.posthog.com",
        flushAt: 20,
        flushInterval: 10_000,
        // Server events key on the visitor's IP, not a person: without this
        // PostHog makes a person profile for every address it sees.
        beforeSend: event => ({
            ...event,
            options: { ...event.options, process_person_profile: false },
        }),
    });
    client.capture(message);
}
