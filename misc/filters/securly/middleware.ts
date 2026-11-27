import {
    enableCache as enableIpCaching,
    lookup as lookupIp,
} from "doc999tor-fast-geoip";
import type { Context, Hono } from "hono";

import { type AppEnv, clientIp, readJsonBody } from "../../http";
import { respondFilterResult } from "../utils/respondFilterError";
import type { Email, Hostname } from "./broker";
import { checkSecurlyFilter } from "./checker";

async function checkSecurly(c: Context<AppEnv>) {
    const { useremail, host, extensionId } =
        await readJsonBody<Record<string, unknown>>(c);
    if (
        typeof useremail !== "string" ||
        !useremail.trim() ||
        typeof host !== "string" ||
        !host.trim() ||
        typeof extensionId !== "string" ||
        !extensionId.trim()
    ) {
        return c.json(
            { error: "useremail, host and extensionId are required." },
            400,
        );
    }

    enableIpCaching();
    const ipData = await lookupIp(clientIp(c) ?? "");
    const [lat, lng] = ipData?.ll ?? [0, 0];

    const result = await checkSecurlyFilter({
        useremail: useremail as Email,
        host: host as Hostname,
        extensionId,
        lat,
        lng,
    });
    return respondFilterResult(c, "securly", host, result);
}

export function useSecurlyMiddleware(app: Hono<AppEnv>) {
    app.post("/filterCheck/securly", checkSecurly);
}
