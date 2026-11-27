import type { Hono, MiddlewareHandler } from "hono";

import { type AppEnv, clientIp } from "../http";
import { captureEvent } from "./posthog";

type Domain = `${string}.${string}`;

/**
 * The registrable domains each tracked filter vendor phones home to:
 * telemetry, policy fetch, classification, licensing. This middleware only
 * rejects matching Host headers on requests that reach Civil. It cannot
 * intercept an installed extension's direct requests to its own backend or
 * prevent privileged DOM inspection; the filter audit documents those paths.
 *
 * Grouped by *vendor*, not by extension id: several vendors ship two or three
 * extensions (Cisco's Security/Umbrella, Lightspeed's Filter/Insight,
 * Securly's core/Classroom) that share the same backend, and the filter route
 * test suite reads this same map keyed by vendor: see
 * `misc/filterProbe/probe.ts`, which reuses it as one half of "did a filter
 * flag us". Keeping one source of truth is why it's exported.
 *
 * Every domain here was read out of the vendor's own shipped bundle under
 * `~/extensions` (host permissions, hardcoded config, telemetry endpoints),
 * except ContentKeeper: its authenticator is a NaCl `.nexe` that configures
 * its endpoint per district and carries no hardcoded host, so its public
 * corporate domain stands in. Shared infrastructure a vendor merely rents
 * (S3, Azure Websites, Twilio, appspot) is deliberately left out: blocking it
 * would break unrelated sites without stopping the filter, which fails over
 * to its own domains anyway. Matching is by suffix (see
 * `hostnameMatchesBlockedDomain`), so the registrable domain covers every
 * subdomain under it.
 */
export const filterVendorDomains = {
    aristotle: ["aristotleinsight.com"],
    blocksi: ["blocksi.net", "appcontext.app"],
    cisco: [
        "opendns.com",
        "opendnstest.com",
        "checkumbrella.com",
        "internetbadguys.com",
    ],
    contentkeeper: ["contentkeeper.com"],
    classlink: [
        "analytics-events.apis.classlink.com",
        "beta-analytics-events.apis.classlink.com",
        "analytics-log.classlink.io",
        "analytics-log-beta.classlink.io",
    ],
    dyknow: ["studentontask.com"],
    gopherbuddy: [],
    prisma: ["classifier.talon-sec.com", "classifier-auf.talon-sec.com"],
    fortiguard: ["fortinet.net", "fortiguard.net"],
    goguardian: ["goguardian.com"],
    hapara: ["hapara.com"],
    iboss: [
        "ibosscloud.com",
        "ibossgov.com",
        "myiboss.net",
        "ibosstest.com",
        "iboss.com",
    ],
    impero: ["imperosoftware.com"],
    imtlazarus: ["imtlazarus.com"],
    interclass: ["interclasscloud.com"],
    lanschool: ["lenovosoftware.com", "lanschool.com", "stone-ware.com"],
    lightspeed: [
        "lightspeedsystems.com",
        "lsfilter.com",
        "catchon.com",
        "lsclassroom.com",
        "lsrelayaccess.com",
        "lsaccess.me",
        "lsurl.me",
    ],
    linewize: ["linewize.net", "linewize.com", "familyzone.com"],
    loilo: ["loilonote.app", "loilo.tv"],
    mobileguardian: ["mobileguardian.com"],
    netsupport: ["classroom.cloud", "netsupportsoftware.com"],
    securly: ["securly.com", "securly.io"],
} as const satisfies Record<string, readonly Domain[]>;

/** Shared Google infrastructure also serves functional traffic; match only the topic. */
const filterVendorPaths = [
    {
        hostname: "pubsub.googleapis.com",
        pathname:
            "/v1/projects/gopher-buddy-prod/topics/session-ingest:publish",
        method: "POST",
    },
];

/** Every vendor domain, flattened: the middleware's default blocklist. */
const domainsToBlock: readonly Domain[] =
    Object.values(filterVendorDomains).flat();

function normalizeHostname(hostname: string): string {
    return hostname
        .toLowerCase()
        .trim()
        .replace(/\.$/, "")
        .replace(/:\d+$/, "");
}

function hostnameMatchesBlockedDomain(
    hostname: string,
    blockedDomain: Domain,
): boolean {
    const normalizedHostname = normalizeHostname(hostname);
    const normalizedBlockedDomain = normalizeHostname(blockedDomain);

    return (
        normalizedHostname === normalizedBlockedDomain ||
        normalizedHostname.endsWith(`.${normalizedBlockedDomain}`)
    );
}

function isBlockedHostname(
    hostname: string,
    blockedDomains: readonly Domain[],
): boolean {
    return blockedDomains.some(domain =>
        hostnameMatchesBlockedDomain(hostname, domain),
    );
}

export function createFilterBlockerMiddleware(options?: {
    domains?: readonly Domain[];
    trustProxyHostHeader?: boolean;
}): MiddlewareHandler<AppEnv> {
    const domains = options?.domains ?? domainsToBlock;

    return async (c, next) => {
        const rawHost = c.req.header(
            options?.trustProxyHostHeader === true
                ? "x-forwarded-host"
                : "host",
        );

        if (!rawHost) return next();

        const hostname = normalizeHostname(rawHost);

        const blockedHost = isBlockedHostname(hostname, domains);
        const blockedPath =
            options?.domains === undefined &&
            filterVendorPaths.some(
                target =>
                    target.hostname === hostname &&
                    target.pathname === c.req.path &&
                    target.method === c.req.method,
            );
        if (blockedHost || blockedPath) {
            captureEvent(c, {
                distinctId: clientIp(c) ?? "unknown",
                event: "filter_hostname_blocked",
                properties: { hostname },
            });
            return c.json(
                {
                    blocked: true,
                    reason: blockedHost
                        ? "Requested hostname matches a blocked domain."
                        : "Requested path matches a blocked telemetry destination.",
                    hostname,
                },
                403,
            );
        }

        return next();
    };
}

export function useFilterBlockerMiddleware(app: Hono<AppEnv>): void {
    app.use(createFilterBlockerMiddleware());
}
