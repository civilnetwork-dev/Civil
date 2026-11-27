// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

/**
 * Solid's compiler folds string constants into templates unquoted, so
 * `href={HOME_URL}` with `HOME_URL = "/"` becomes `<a href=/>`. Browsers read
 * that as `href="/"` (WHATWG unquoted attribute value state); unpatched
 * happy-dom read `/>` as a self-closing tag and dropped the value
 * (patches/happy-dom@*.patch).
 */
const CASES: [html: string, outer: string][] = [
    ["<a href=/>x", '<a href="/">x</a>'],
    ["<a href= />x", '<a href="/">x</a>'],
    ["<a href=a/>x", '<a href="a/">x</a>'],
    ['<a href="/"/>x', '<a href="/">x</a>'],
    ["<input value=x />", '<input value="x">'],
];

describe("happy-dom parser on unquoted attribute values", () => {
    it.each(CASES)("parses %s like a browser", (html, outer) => {
        const template = document.createElement("template");
        template.innerHTML = html;
        expect((template.content.firstChild as Element).outerHTML).toBe(outer);
    });
});
