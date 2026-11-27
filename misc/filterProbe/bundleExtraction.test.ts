import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { strToU8, zipSync } from "fflate";
import { afterEach, expect, it } from "vitest";

import { unpackPackage } from "./downloadBundles";

const entry = { folder: "test", id: "test", updateUrl: "https://example.com" };
const directories: string[] = [];
function destination() {
    const path = mkdtempSync(join(tmpdir(), "civil-bundle-"));
    directories.push(path);
    return join(path, entry.folder);
}

afterEach(() => {
    for (const path of directories.splice(0)) rmSync(path, { recursive: true });
});

it("extracts legacy ZIP files with a valid manifest", () => {
    const path = destination();
    unpackPackage(
        zipSync({
            "manifest.json": strToU8(
                '{"manifest_version":3,"name":"test","version":"1"}',
            ),
            "nested/worker.js": strToU8("test"),
            "empty.txt": new Uint8Array(),
        }),
        entry,
        path,
    );
    expect(readFileSync(join(path, "nested/worker.js"), "utf8")).toBe("test");
    expect(readFileSync(join(path, "empty.txt"))).toHaveLength(0);
    expect(existsSync(join(path, "manifest.json"))).toBe(true);
});

it("does not publish a bundle when extraction fails midway", () => {
    const path = destination();
    const archive = zipSync({
        "manifest.json": strToU8("{}"),
        worker: strToU8("file"),
        "worker/nested.js": strToU8("conflicting child"),
    });

    expect(() => unpackPackage(archive, entry, path)).toThrow();
    expect(readdirSync(dirname(path))).toEqual([]);
});

it("preserves an incomplete existing bundle without merging files", () => {
    const path = destination();
    mkdirSync(path);
    writeFileSync(join(path, "old-worker.js"), "old package");
    const archive = zipSync({ "manifest.json": strToU8("{}") });

    expect(() => unpackPackage(archive, entry, path)).toThrow();
    expect(readdirSync(path)).toEqual(["old-worker.js"]);
});

const badManifests = ["", "null", "[]", "{malformed"];
it.each(badManifests)("does not cache invalid manifest %s", manifest => {
    const path = destination();
    expect(() =>
        unpackPackage(
            zipSync({
                "manifest.json": strToU8(manifest),
            }),
            entry,
            path,
        ),
    ).toThrow();
    expect(existsSync(join(path, "manifest.json"))).toBe(false);
});

const escapedPaths = ["../outside.js", "..\\outside.js", "C:/outside.js"];
it.each(escapedPaths)(
    "rejects escaping path %s before writing the cache marker",
    file => {
        const path = destination();
        expect(() =>
            unpackPackage(
                zipSync({
                    "manifest.json": strToU8("{}"),
                    [file]: strToU8("test"),
                }),
                entry,
                path,
            ),
        ).toThrow("escapes");
        expect(existsSync(join(path, "manifest.json"))).toBe(false);
    },
);

it.each([
    ["1.0", true],
    ["2", false],
    ["", false],
])(
    "checks the advertised version %j before writing files",
    (version, matches) => {
        const path = destination();
        const zip = zipSync({ "manifest.json": strToU8('{"version":"1"}') });
        const unpack = () => unpackPackage(zip, entry, path, version);
        if (matches) {
            unpack();
        } else {
            expect(unpack).toThrow(
                "Package version does not match the update feed",
            );
        }
        expect(existsSync(join(path, "manifest.json"))).toBe(matches);
    },
);

it("requires signed bytes for newly catalogued extensions", () => {
    const path = destination();
    expect(() =>
        unpackPackage(
            zipSync({
                "manifest.json": strToU8("{}"),
            }),
            { ...entry, source: "crx" },
            path,
        ),
    ).toThrow("signed CRX");
});
