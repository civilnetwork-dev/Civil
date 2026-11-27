import { describe, expect, it } from "vitest";

import {
    externalizeScripts,
    InlineScripts,
    INLINE_PATH,
    TRUSTED_TYPES_PATH,
    TRUSTED_TYPES_SOURCE,
} from "./csp";

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8">
<script async>window.a = 1</script>
<script type="application/json" id="data">{"b":2}</script>
<script src="/app.js"></script>
<script type="module" async>import "/m.js"</script>
</head><body><script></script></body></html>`;

async function moved(tag?: boolean) {
    const stored: string[] = [];
    const html = await externalizeScripts(
        PAGE,
        code => {
            stored.push(code);
            return `k${stored.length}`;
        },
        { tag },
    );
    return { html, stored };
}

describe("externalizeScripts", () => {
    it("gives each inline script a file and keeps the element as it was", async () => {
        const { html, stored } = await moved(false);
        // the text stays for hydration; async goes, a classic inline script ignored it
        expect(html).toContain(
            `<script src="${INLINE_PATH}k1.js">window.a = 1</script>`,
        );
        expect(html).toContain(
            `<script type="module" async src="${INLINE_PATH}k2.js">import "/m.js"</script>`,
        );
        expect(stored).toEqual([
            `${TRUSTED_TYPES_SOURCE}window.a = 1`,
            `${TRUSTED_TYPES_SOURCE}import "/m.js"`,
        ]);
    });

    it("leaves data, files and empty scripts alone", async () => {
        const { html } = await moved(false);
        expect(html).toContain(
            `<script type="application/json" id="data">{"b":2}</script>`,
        );
        expect(html).toContain(`<script src="/app.js"></script>`);
        expect(html).toContain("<body><script></script></body>");
        expect(html).not.toContain(TRUSTED_TYPES_PATH);
    });

    it("moves a data: URL script's code to a file too", async () => {
        const src = `data:text/javascript;charset=utf-8;base64,${btoa("boot(1)")}`;
        const stored: string[] = [];
        const html = await externalizeScripts(
            `<head><script defer src="${src}"></script></head>`,
            code => (stored.push(code), "d1"),
            { tag: false },
        );
        expect(html).toBe(
            `<head><script defer src="${INLINE_PATH}d1.js"></script></head>`,
        );
        expect(stored).toEqual([`${TRUSTED_TYPES_SOURCE}boot(1)`]);
    });

    it("puts the policy first in <head> when asked", async () => {
        const { html } = await moved(true);
        expect(html).toContain(
            `<head><script src="${TRUSTED_TYPES_PATH}"></script><meta`,
        );
    });
});

describe("the default Trusted Types policy", () => {
    it("makes the default policy once", () => {
        const made: string[] = [];
        const trustedTypes = {
            defaultPolicy: null as unknown,
            createPolicy(name: string) {
                made.push(name);
                trustedTypes.defaultPolicy = {};
            },
        };
        // the file's source, as a page runs it, against a stand-in factory
        const run = new Function("globalThis", TRUSTED_TYPES_SOURCE);
        run({ trustedTypes });
        run({ trustedTypes });
        expect(made).toEqual(["default"]);
    });
});

describe("InlineScripts", () => {
    it("serves what it was given, the policy, and 404 for the rest", async () => {
        const scripts = new InlineScripts(1);
        const first = await scripts.put("one()");
        const second = await scripts.put("two()");
        expect(
            await scripts.response(`${INLINE_PATH}${second}.js`)?.text(),
        ).toBe("two()");
        // over the limit, the oldest goes
        expect(scripts.response(`${INLINE_PATH}${first}.js`)?.status).toBe(404);
        expect(await scripts.response(TRUSTED_TYPES_PATH)?.text()).toBe(
            TRUSTED_TYPES_SOURCE,
        );
        expect(scripts.response("/other.js")).toBeNull();
    });
});
