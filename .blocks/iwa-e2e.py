#!/usr/bin/env python3
# /// block
# name = "iwa-e2e"
# summary = "Install an IWA bundle in Chrome dev mode; check its Wisp engine, transports and a proxied frame."
# effects = "exec"
# example = ["--bundle", "$FIXTURES/head.swbn", "--dry", "1"]
# matches = ['install-isolated-web-app-from-file', 'isolated-app://']
#
# [returns]
# keys = ["ok", "id", "checks", "errors"]
# doc = "checks: what the app page reported (scramjetError, epoxy@2 and libcurl requests through the engine, a proxied frame's title and whether it may open a TCPSocket, the app's own socket access, the API the app answers: suggestions count, favicon, the anonymous session from Civil's server, a restricted site's status); errors: the first CSP, Trusted Types and script errors the page logged"
#
# [params]
# bundle = { type = "path", default = "dist/civil.swbn", help = "Signed Web Bundle to install (bun run build:iwa)" }
# chrome = { type = "path", default = "C:/Program Files/Google/Chrome/Application/chrome.exe", help = "Chrome 158 or later" }
# url = { type = "str", default = "https://example.com/", help = "Page the checks fetch and proxy" }
# timeout = { type = "int", default = 180, min = 30, max = 900, help = "Seconds for the whole check" }
# all = { type = "int", default = 0, min = 0, max = 1, help = "1: every message the page logged, not only errors, and counts: how often each came" }
# dry = { type = "int", default = 0, min = 0, max = 1, help = "1: only read the bundle ID" }
#
# [provenance]
# created = "2026-11-25"
# source = "local"
#
# [stamp]
# verified = "8a0cc61242b6"
# ///
"""End-to-end check of Civil as an Isolated Web App: runs misc/wisp/browser/e2e.ts (README there)."""
import argparse
import json
import os
import re
import subprocess
import sys


def bundle_id(path):
    """The Web Bundle ID: the integrity block names it near the file's start."""
    with open(path, "rb") as f:
        m = re.search(rb"[a-z2-7]{56}", f.read(4096))
    if not m:
        raise RuntimeError(f"no Web Bundle ID in {path}")
    return m.group().decode()


def run(a):
    cmd = ["bun", "misc/wisp/browser/e2e.ts", a.bundle, a.url] + (["--all"] if a.all else [])
    r = subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=a.timeout,
                       env=dict(os.environ, CHROME=a.chrome))
    lines = [l for l in r.stdout.splitlines() if l.startswith("{")]
    if not lines:
        tail = (r.stderr or r.stdout).strip().splitlines()[-3:]
        raise RuntimeError(" | ".join(tail) or f"e2e.ts exited {r.returncode}")
    return json.loads(lines[-1])


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--bundle", default="dist/civil.swbn")
    p.add_argument("--chrome", default="C:/Program Files/Google/Chrome/Application/chrome.exe")
    p.add_argument("--url", default="https://example.com/")
    p.add_argument("--timeout", type=int, default=180)
    p.add_argument("--all", type=int, default=0)
    p.add_argument("--dry", type=int, default=0)
    a = p.parse_args()
    try:
        if a.dry:
            out = {"ok": True, "id": f"isolated-app://{bundle_id(a.bundle)}/", "checks": None, "errors": []}
        else:
            out = run(a)
    except Exception as e:  # one JSON answer, whatever failed
        print(json.dumps({"error": f"{type(e).__name__}: {e}"}))
        sys.exit(1)
    print(json.dumps(out))
    sys.exit(0 if out.get("ok") else 1)


if __name__ == "__main__":
    main()
