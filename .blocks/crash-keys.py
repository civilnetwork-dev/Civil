#!/usr/bin/env python3
# /// block
# name = "crash-keys"
# summary = "What a Chrome minidump says about a crash: exception code, faulting module and offset, crash keys."
# effects = "read"
# example = ["--dir", "$FIXTURES/Crashpad/reports"]
# matches = ['Crashpad', '\.dmp', 'minidump']
#
# [returns]
# keys = ["dump", "exception", "module", "keys"]
# doc = "exception: code in hex (0x80000003 is STATUS_BREAKPOINT, a CHECK or V8 fatal) and address; module: the loaded module holding that address and the offset into it; keys: Chrome's crash keys (ptype, loaded-origin-*, web-frame-count, has-wasm), switch-* and num-* left out unless --all 1. A proxy-e2e --profile run leaves its dumps in <profile>/Crashpad/reports. An official build's CHECK carries no message: rerun proxy-e2e with --exe on a Chromium snapshot to have it logged"
#
# [params]
# dump = { type = "path", default = "", help = "The .dmp file" }
# dir = { type = "path", default = "", help = "Or a folder: its newest .dmp" }
# all = { type = "int", default = 0, min = 0, max = 1, help = "1: every crash key, switch-* and num-* included" }
#
# [provenance]
# created = "2026-11-28"
# source = "local"
#
# [stamp]
# verified = "d51329d4e6e3"
# ///
"""Read a Crashpad minidump without a debugger: enough to tell a CHECK from an OOM and see which page died."""
import argparse
import json
import pathlib
import struct
import sys

EXCEPTION_STREAM = 6
MODULE_LIST_STREAM = 4
CRASHPAD_INFO_STREAM = 0x43500001


class Dump:
    def __init__(self, data):
        if data[:4] != b"MDMP":
            raise ValueError("not a minidump")
        self.d = data
        count, rva = struct.unpack_from("<II", data, 8)
        self.streams = {}
        for i in range(count):
            kind, size, at = struct.unpack_from("<III", data, rva + 12 * i)
            self.streams[kind] = (size, at)

    def u32(self, at):
        return struct.unpack_from("<I", self.d, at)[0]

    def utf8(self, at):  # MinidumpUTF8String
        return self.d[at + 4 : at + 4 + self.u32(at)].decode("utf-8", "replace")

    def utf16(self, at):  # MINIDUMP_STRING
        return self.d[at + 4 : at + 4 + self.u32(at)].decode("utf-16-le", "replace")

    def exception(self):
        _, at = self.streams[EXCEPTION_STREAM]
        code, _flags, _rec, address = struct.unpack_from("<IIQQ", self.d, at + 8)
        return code, address

    def modules(self):
        _, at = self.streams[MODULE_LIST_STREAM]
        for i in range(self.u32(at)):
            base, size, _sum, _time, name = struct.unpack_from("<QIIII", self.d, at + 4 + 108 * i)
            yield base, size, self.utf16(name)

    def annotations(self):
        """Crashpad's simple annotations and every module's annotation objects."""
        if CRASHPAD_INFO_STREAM not in self.streams:
            return {}
        _, at = self.streams[CRASHPAD_INFO_STREAM]
        keys = {}
        _size, simple = struct.unpack_from("<II", self.d, at + 36)
        keys.update(self.dictionary(simple))
        _size, mods = struct.unpack_from("<II", self.d, at + 44)
        for i in range(self.u32(mods)):
            _index, _size, info = struct.unpack_from("<III", self.d, mods + 4 + 12 * i)
            _size, simple = struct.unpack_from("<II", self.d, info + 12)
            keys.update(self.dictionary(simple))
            _size, objects = struct.unpack_from("<II", self.d, info + 20)
            for j in range(self.u32(objects) if objects else 0):
                name, kind, _r, value = struct.unpack_from("<IHHI", self.d, objects + 4 + 12 * j)
                raw = self.d[value + 4 : value + 4 + self.u32(value)]
                keys[self.utf8(name)] = raw.decode("utf-8", "replace") if kind == 1 else raw.hex()
        return keys

    def dictionary(self, at):  # MinidumpSimpleStringDictionary
        if not at:
            return {}
        pairs = struct.unpack_from(f"<{2 * self.u32(at)}I", self.d, at + 4)
        return {self.utf8(k): self.utf8(v) for k, v in zip(pairs[::2], pairs[1::2])}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--dump", default="")
    p.add_argument("--dir", default="")
    p.add_argument("--all", type=int, default=0)
    a = p.parse_args()
    try:
        path = pathlib.Path(a.dump) if a.dump else None
        if not path and a.dir:
            dumps = sorted(pathlib.Path(a.dir).glob("*.dmp"), key=lambda f: f.stat().st_mtime)
            path = dumps[-1] if dumps else None
        if not path:
            raise ValueError("no dump: pass --dump, or a --dir holding one")
        dump = Dump(path.read_bytes())
        code, address = dump.exception()
        module = next(
            ({"name": pathlib.PureWindowsPath(n).name, "offset": hex(address - b)}
             for b, s, n in dump.modules() if b <= address < b + s),
            None,
        )
        keys = dump.annotations()
        if not a.all:
            keys = {k: v for k, v in keys.items() if not k.startswith(("switch-", "num-"))}
        out = {"dump": str(path), "exception": {"code": hex(code), "address": hex(address)}, "module": module, "keys": keys}
    except Exception as e:  # one JSON answer, whatever failed
        print(json.dumps({"error": f"{type(e).__name__}: {e}"[:500]}))
        sys.exit(1)
    print(json.dumps(out))


if __name__ == "__main__":
    main()
