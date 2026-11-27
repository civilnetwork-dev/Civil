/**
 * Pages under an Isolated Web App's fixed CSP: scripts come only from the
 * app's own URLs (no inline script, no eval) and every DOM sink takes
 * Trusted Types. Inline scripts move to URLs of their own, and a default
 * Trusted Types policy loads before any other script. vite.ts does this to
 * the app's pages when it packs them; a proxy's service worker does it to
 * the pages it serves (InlineScripts).
 */

/**
 * The default Trusted Types policy: the app's sinks, and a proxied page's,
 * take strings as they are. A proxy renders whatever its pages render, so
 * no policy can do more here; the CSP still keeps scripts to the app's own URLs.
 */
export function defaultPolicy(): void {
    const tt = (
        globalThis as {
            trustedTypes?: {
                defaultPolicy: unknown;
                createPolicy(name: string, rules: object): unknown;
            };
        }
    ).trustedTypes;
    if (!tt || tt.defaultPolicy) return;
    const same = (s: string) => s;
    tt.createPolicy("default", {
        createHTML: same,
        createScript: same,
        createScriptURL: same,
    });
}

/** Where a page loads it from, and that file's source. */
export const TRUSTED_TYPES_PATH = "/_iwa/trusted-types.js";
export const TRUSTED_TYPES_SOURCE = `(${defaultPolicy})();\n`;

/** Moved inline scripts: `${INLINE_PATH}<key>.js` */
export const INLINE_PATH = "/_iwa/inline/";

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
/** The type attributes a browser runs: none, module, or a JavaScript MIME type. */
const RUNS =
    /^(|module|(text|application)\/(x-)?(java|ecma)script|text\/jscript)$/i;
const DATA_SRC =
    /\bsrc\s*=\s*(["'])data:(?:text|application)\/(?:x-)?(?:java|ecma)script[^,]*;base64,([A-Za-z0-9+/=]*)\1/i;
const ASYNC_DEFER = /\s(async|defer)(\s*=\s*("[^"]*"|'[^']*'|[^\s>]*))?/gi;
const TT_TAG = `<script src="${TRUSTED_TYPES_PATH}"></script>`;

export interface ExternalizeOptions {
    /**
     * The policy's own script first in <head> too (default): for pages whose
     * first scripts are files already, as a proxy's are. A page that hydrates
     * its whole document (Solid, React) takes no extra element: its moved
     * scripts start with the policy instead.
     */
    tag?: boolean;
}

/**
 * `html` with each inline script moved out: `store` keeps its code, which
 * starts by making the default policy, and gives back its key. The element
 * stays where it was, text and all, so a page that hydrates finds the DOM
 * it rendered: with `src` set, a browser runs the file and ignores the text,
 * and the CSP does not count it as inline. Scripts a browser does not run
 * (JSON, templates) stay as they are.
 */
export async function externalizeScripts(
    html: string,
    store: (code: string) => string | Promise<string>,
    { tag = true }: ExternalizeOptions = {},
): Promise<string> {
    const parts: (string | Promise<string>)[] = [];
    let last = 0;
    for (const m of html.matchAll(SCRIPT)) {
        const [all, attrs = "", code = ""] = m;
        const data = DATA_SRC.exec(attrs);
        if (data) {
            // nor are data: URLs a script source under the CSP (a proxy's
            // bootstrap comes as one): their code moves the same way
            const bytes = Uint8Array.from(atob(data[2]!), c => c.charCodeAt(0));
            const js = new TextDecoder().decode(bytes);
            parts.push(
                html.slice(last, m.index),
                Promise.resolve(store(TRUSTED_TYPES_SOURCE + js)).then(
                    key =>
                        `<script${attrs.replace(DATA_SRC, `src="${INLINE_PATH}${key}.js"`)}>${code}</script>`,
                ),
            );
            last = m.index + all.length;
            continue;
        }
        const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attrs)?.[1] ?? "";
        if (/\bsrc\s*=/i.test(attrs) || !RUNS.test(type) || !code.trim())
            continue;
        // an inline classic script ignores async and defer; with src, it would not
        const kept = /module/i.test(type)
            ? attrs
            : attrs.replace(ASYNC_DEFER, "");
        parts.push(
            html.slice(last, m.index),
            Promise.resolve(store(TRUSTED_TYPES_SOURCE + code)).then(
                key =>
                    `<script${kept} src="${INLINE_PATH}${key}.js">${code}</script>`,
            ),
        );
        last = m.index + all.length;
    }
    parts.push(html.slice(last));
    const out = (await Promise.all(parts)).join("");
    return tag ? withTrustedTypes(out) : out;
}

/** The default policy's script, first in the document. */
function withTrustedTypes(html: string): string {
    if (html.includes(TT_TAG)) return html;
    const head = /<head\b[^>]*>/i.exec(html) ?? /<html\b[^>]*>/i.exec(html);
    if (!head) return TT_TAG + html;
    const at = head.index + head[0].length;
    return html.slice(0, at) + TT_TAG + html.slice(at);
}

/** A key for `code`: SHA-256, hex, the first 16 bytes. */
async function scriptKey(code: string): Promise<string> {
    const d = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(code),
    );
    return Array.from(new Uint8Array(d, 0, 16), b =>
        b.toString(16).padStart(2, "0"),
    ).join("");
}

/**
 * The inline scripts of the pages a service worker served, by key, for the
 * requests that follow. The newest stay: a page asks for its scripts while
 * it loads.
 */
export class InlineScripts {
    readonly #code = new Map<string, string>();

    constructor(readonly limit = 4096) {}

    async put(code: string): Promise<string> {
        const key = await scriptKey(code);
        this.#code.delete(key);
        this.#code.set(key, code);
        if (this.#code.size > this.limit)
            this.#code.delete(this.#code.keys().next().value!);
        return key;
    }

    /** The answer to a request for INLINE_PATH or TRUSTED_TYPES_PATH, or null. */
    response(pathname: string): Response | null {
        const js = { "Content-Type": "text/javascript; charset=utf-8" };
        if (pathname === TRUSTED_TYPES_PATH)
            return new Response(TRUSTED_TYPES_SOURCE, { headers: js });
        if (!pathname.startsWith(INLINE_PATH)) return null;
        const code = this.#code.get(pathname.slice(INLINE_PATH.length, -3));
        return code === undefined
            ? new Response(null, { status: 404 })
            : new Response(code, { headers: js });
    }
}
