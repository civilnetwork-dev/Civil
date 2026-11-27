import type { Context } from "hono";

import { type AppEnv, clientIp } from "../../http";
import { captureEvent } from "../posthog";

/** Records one failed vendor check against the visitor's address. */
export function captureFilterError(
    c: Context<AppEnv>,
    filter: string,
    url: string,
    error: { type: string; message: string },
    properties: Record<string, unknown> = {},
): void {
    captureEvent(c, {
        distinctId: clientIp(c) ?? "unknown",
        event: "filter_error",
        properties: {
            filter,
            url,
            errorType: error.type,
            errorMessage: error.message,
            ...properties,
        },
    });
}
