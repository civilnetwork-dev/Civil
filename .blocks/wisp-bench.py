#!/usr/bin/env python3
# /// block
# name = "wisp-bench"
# summary = "Civil's Wisp engine vs finalwisp in WSL, with finalwisp's load generator: medians and ratios."
# effects = "exec"
# example = ["--results", "$FIXTURES/results.json"]
# matches = ['wst matrix', 'wbench run']
#
# [returns]
# keys = ["ok", "results", "cases", "slowest"]
# doc = "cases: one row per test (conns x streams) with each server's median (MiB/s; req/s for rr and churn) and each other server's ratio to finalwisp (name_x); errors lists cells that had errors; slowest = each server's lowest ratio"
#
# [params]
# matrix = { type = "path", default = "misc/wisp/bench/matrix.json", help = "Matrix file, finalwisp's wst format" }
# reps = { type = "int", default = 1, min = 1, max = 9, help = "Runs of the whole matrix; each value is their median" }
# only = { type = "str", default = "", help = "Space-separated server names to run (default: every server in the matrix)" }
# build = { type = "int", default = 1, min = 0, max = 1, help = "1: copy misc/wisp into WSL and build the engine first" }
# distro = { type = "str", default = "Debian", help = "WSL distribution" }
# home = { type = "str", default = "wispbench", help = "Directory under the WSL home with fw/, a built finalwisp checkout" }
# results = { type = "path", default = "", help = "Summarize this saved results JSON instead of running" }
# timeout = { type = "int", default = 3600, min = 60, max = 14400, help = "Seconds the whole run may take" }
#
# [provenance]
# created = "2026-11-25"
# source = "local"
#
# [stamp]
# verified = "81a1ab09b820"
# ///
"""Benchmark the Wisp engine head to head with finalwisp (misc/wisp/bench/README.md)."""
import argparse
import json
import os
import re
import statistics
import subprocess
import sys

METRIC = {"upload": "mib_s_up", "download": "mib_s_down", "echo": "mib_s_up"}
REFERENCE = "finalwisp"


def wsl_path(path):
    full = os.path.abspath(path).replace("\\", "/")
    drive = re.match(r"^([A-Za-z]):/(.*)$", full)
    return f"/mnt/{drive[1].lower()}/{drive[2]}" if drive else full


def wsl(distro, script, timeout):
    proc = subprocess.run(
        ["wsl.exe", "-d", distro, "-e", "bash", "-lc", script],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout,
    )
    out = proc.stdout.decode("utf-8", "replace").replace("\0", "")
    return proc.returncode, out


def run(args):
    home = f'"$HOME/{args.home}"'
    only = " ".join(re.findall(r"[\w.-]+", args.only))
    build = ""
    if args.build:
        build = f"""
cd "{wsl_path('misc/wisp')}"
tar --exclude=native/target --exclude='native/*.node' --exclude=zig-client -cf - handoff.ts native bench \\
  | (cd "$W/civil" && rm -rf handoff.ts native bench && tar -xf -)
find "$W/civil" -type f \\( -name '*.ts' -o -name '*.js' -o -name '*.json' \\) -exec sed -i 's/\\r$//' {{}} +
cd "$W/civil/native"
CARGO_TARGET_DIR="$W/civil-target" cargo build --release -q 2>&1 | tail -5 >&2
cp "$W/civil-target/release/libwisp_server_fast.so" wisp-server-fast.linux-x64-gnu.node
"""
    script = f"""set -e
W={home}
test -x "$W/fw/bench/target/release/wbench" -a -x "$W/fw/server/target/release/finalwisp" || {{ echo NOFW; exit 3; }}
mkdir -p "$W/civil" "$W/runs"
{build}
mkdir -p "$W/civil/bench"
tr -d '\\r' < "{wsl_path(args.matrix)}" > "$W/civil/bench/.run.json"
cd "$W/fw"
bench/wst matrix "$W/civil/bench/.run.json" --reps {args.reps} {'--only ' + only if only else ''} --out-dir "$W/runs" >/dev/null 2>&1
# wst names its results file only when it runs one rep: take the newest
echo "results: $(ls -t "$W/runs"/*.json | head -1)"
"""
    code, out = wsl(args.distro, script, args.timeout)
    if "NOFW" in out:
        raise ValueError(f"no built finalwisp in ~/{args.home}/fw of {args.distro}: see misc/wisp/bench/README.md")
    found = re.search(r"^results: (\S+)", out, re.M)
    if code != 0 or not found:
        raise ValueError(f"the run failed (exit {code}): {out.strip()[-300:]}")
    code, text = wsl(args.distro, f"cat '{found[1]}'", 60)
    return found[1], json.loads(text)


def summarize(name, data):
    rows = data["results"] if isinstance(data, dict) else data
    cells, errors = {}, []
    for r in rows:
        key = f"{r['test']} {r['conns']}x{r['streams']}"
        value = r.get(METRIC.get(r["test"], "rps"), 0.0)
        cells.setdefault(key, {}).setdefault(r["server"], []).append(value)
        if r.get("errors"):
            errors.append(f"{r['server']} {key}")
    cases, slowest = [], {}
    for key, by in cells.items():
        row = {"case": key}
        med = {s: round(statistics.median(v), 1) for s, v in by.items()}
        row.update(med)
        ref = med.get(REFERENCE)
        for s, v in med.items():
            if s == REFERENCE or not ref:
                continue
            x = round(v / ref, 2)
            row[f"{s}_x"] = x
            if s not in slowest or x < slowest[s]["x"]:
                slowest[s] = {"case": key, "x": x}
        cases.append(row)
    return {"ok": True, "results": name, "cases": cases, "errors": sorted(set(errors)), "slowest": slowest}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matrix", default="misc/wisp/bench/matrix.json")
    parser.add_argument("--reps", type=int, default=1)
    parser.add_argument("--only", default="")
    parser.add_argument("--build", type=int, default=1, choices=(0, 1))
    parser.add_argument("--distro", default="Debian")
    parser.add_argument("--home", default="wispbench")
    parser.add_argument("--results", default="")
    parser.add_argument("--timeout", type=int, default=3600)
    args = parser.parse_args()
    if not 1 <= args.reps <= 9 or not 60 <= args.timeout <= 14400:
        parser.error("--reps must be 1-9 and --timeout 60-14400")
    if not re.fullmatch(r"[\w.-]+", args.home) or not re.fullmatch(r"[\w.-]+", args.distro):
        parser.error("--home and --distro take a plain name")
    if args.results:
        with open(args.results, encoding="utf-8") as fh:
            return summarize(args.results, json.load(fh))
    return summarize(*run(args))


if __name__ == "__main__":
    try:
        answer, code = main(), 0
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        answer, code = {"error": str(exc)}, 1
    print(json.dumps(answer))
    sys.exit(code)
