// Everything else about the environment lives in .env.schema, which Varlock
// validates at startup. ClassLink's rules span several variables and the URL's
// shape, so they stay here, read from process.env (Varlock fills it too).

export interface ClassLinkConfig {
    issuer: string;
    clientId: string;
    clientSecret: string;
    authOrigin: string;
}

const CLASSLINK_ENV = [
    "CLASSLINK_ISSUER",
    "CLASSLINK_CLIENT_ID",
    "CLASSLINK_CLIENT_SECRET",
] as const;

function authConfigUrl(value: string, name: string, production: boolean): URL {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new Error(`${name} must be an absolute URL`);
    }
    const localhost = ["localhost", "127.0.0.1", "[::1]"].includes(
        url.hostname,
    );
    if (
        (url.protocol !== "https:" &&
            !(url.protocol === "http:" && localhost && !production)) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
    ) {
        throw new Error(
            `${name} must use HTTPS without credentials, query or fragment (HTTP localhost is allowed in development)`,
        );
    }
    return url;
}

/** ClassLink is optional, but a partially configured provider must never start. */
export function getClassLinkConfig(
    env: Record<string, string | undefined> = process.env,
): ClassLinkConfig | null {
    if (!CLASSLINK_ENV.some(name => env[name])) return null;
    const missing: string[] = CLASSLINK_ENV.filter(name => !env[name]?.trim());
    if (!env.BETTER_AUTH_URL?.trim()) missing.push("BETTER_AUTH_URL");
    if (missing.length) {
        throw new Error(
            `ClassLink requires all configuration variables: ${missing.join(", ")}`,
        );
    }
    const production = env.NODE_ENV === "production";
    const issuer = env.CLASSLINK_ISSUER!.trim();
    authConfigUrl(issuer, "CLASSLINK_ISSUER", production);
    const auth = authConfigUrl(
        env.BETTER_AUTH_URL!,
        "BETTER_AUTH_URL",
        production,
    );
    if (auth.pathname !== "/") {
        throw new Error(
            "BETTER_AUTH_URL must be the canonical origin without a path when ClassLink is enabled",
        );
    }
    return {
        issuer,
        clientId: env.CLASSLINK_CLIENT_ID!.trim(),
        clientSecret: env.CLASSLINK_CLIENT_SECRET!,
        authOrigin: auth.origin,
    };
}
