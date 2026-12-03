import { PRODUCTION_HOST } from "$config/shared/productionHost";
import type { Properties } from "posthog-js";

export function isProductionHost(): boolean {
    return window.location.host === PRODUCTION_HOST;
}

/**
 * posthog-js's default rrweb `blockClass`. Put it on an ancestor of the tab
 * frames, never on an iframe itself: rrweb still serializes a blocked
 * iframe's document once it loads, but skips everything under a blocked
 * element, in the full snapshot and in later mutations alike.
 */
export const RECORDER_BLOCK_CLASS = "ph-no-capture";

const BENIGN_MESSAGES = [
    // epoxy's own WASM runtime (src/lib/transport.ts's failover order)
    // throws this the instant a stale closure fires after the transport has
    // already died and been rotated away from. The load watchdog in
    // src/lib/useIframeManager.ts already retries or falls back for the
    // user; the WASM's internal panic on top of that is noise.
    "closure invoked recursively or after being dropped",
    // The session recorder walks into the sandboxed Scramjet proxy frame and
    // gets the exact SecurityError a real cross-origin frame would throw: an
    // intentional boundary the proxy's whole design depends on.
    "from accessing a cross-origin frame",
];

type ExceptionEntry = {
    value?: unknown;
    stacktrace?: { frames?: { filename?: unknown }[] };
};

// The recorder serializing a Scramjet-patched page in a tab frame read
// `toLowerCase` of an undefined name (Chrome OS, posthog-js 1.440.0). The
// frames are blocked from recording now; this keeps tabs still running an
// older build quiet. Matched on the recorder's own stack frames (the bundled
// chunk keeps its `posthog-recorder` name), so the same TypeError from app
// code still reports.
function isRecorderTypeError(list: unknown): boolean {
    return (
        Array.isArray(list) &&
        list.some(
            (e: ExceptionEntry) =>
                typeof e?.value === "string" &&
                e.value.includes("(reading 'toLowerCase')") &&
                (e.stacktrace?.frames ?? []).some(
                    f =>
                        typeof f?.filename === "string" &&
                        f.filename.includes("posthog-recorder"),
                ),
        )
    );
}

/**
 * Exceptions seen in production that are real but not actionable. Dropped in
 * `before_send` rather than swallowed earlier: autocapture still sees and
 * handles them, only the report is skipped.
 */
export function isKnownBenignException(properties: Properties): boolean {
    const values = properties.$exception_values;
    return (
        (Array.isArray(values) &&
            values.some(
                v =>
                    typeof v === "string" &&
                    BENIGN_MESSAGES.some(m => v.includes(m)),
            )) ||
        isRecorderTypeError(properties.$exception_list)
    );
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
