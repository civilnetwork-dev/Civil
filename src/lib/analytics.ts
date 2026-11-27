import { PRODUCTION_HOST } from "$config/shared/productionHost";
import type { Properties } from "posthog-js";

export function isProductionHost(): boolean {
    return window.location.host === PRODUCTION_HOST;
}

/**
 * Captures `event` only when `value` differs from what this browser last
 * reported under `key`. Filter and district detection rerun on every visit,
 * and returning visitors sent PostHog the same answer each time. The value is
 * stored only once a capture went out, so a visit without PostHog (analytics
 * off, opted out, not production) leaves the next one to report it.
 */
export function captureChange(
    event: string,
    key: string,
    value: string,
    properties: Properties,
): void {
    try {
        if (localStorage.getItem(key) === value) return;
    } catch {}
    const posthog = window.posthog;
    if (!isProductionHost() || !posthog || posthog.has_opted_out_capturing())
        return;
    posthog.capture(event, properties);
    try {
        localStorage.setItem(key, value);
    } catch {}
}
