#!/usr/bin/env python3
# /// block
# name = "wisp-linux-test"
# summary = "Copy the Wisp engine into WSL, run clippy and cargo test there (Linux-only code paths)."
# effects = "exec"
# example = ["--log", "$FIXTURES/log.txt"]
# matches = ['cargo test', 'cargo clippy']
#
# [returns]
# keys = ["ok", "clippy", "passed", "failed", "failures"]
# doc = "clippy = its first findings (empty when clean); passed/failed = cargo test totals; failures = the names of failed tests"
#
# [params]
# distro = { type = "str", default = "Debian", help = "WSL distribution" }
# home = { type = "str", default = "wispbench", help = "Directory under the WSL home for the copy (civil/) and its build" }
# log = { type = "path", default = "", help = "Parse this saved output instead of running" }
#
# [stamp]
# verified = "50e33c9a9c9c"
# ///
"""Lint and test misc/wisp/native on Linux from Windows (code under cfg(target_os = "linux"))."""
import argparse
import json
import os
import re
import subprocess
import sys

RESULT = re.compile(r"test result: \w+\. (\d+) passed; (\d+) failed")
FAILED = re.compile(r"^test (\S+) \.\.\. FAILED$", re.M)
LINT = re.compile(r"^(?:error|warning)(?:\[\w+\])?: .+$", re.M)


def wsl_path(path):
    full = os.path.abspath(path).replace("\\", "/")
    drive = re.match(r"^([A-Za-z]):/(.*)$", full)
    return f"/mnt/{drive[1].lower()}/{drive[2]}" if drive else full


def parse(out):
    passed = failed = 0
    for p, f in RESULT.findall(out):
        passed, failed = passed + int(p), failed + int(f)
    lint = [m for m in LINT.findall(out) if "generated" not in m and "build failed" not in m][:5]
    failures = FAILED.findall(out)[:10]
    ok = not lint and failed == 0 and passed > 0
    return {"ok": ok, "clippy": lint, "passed": passed, "failed": failed, "failures": failures}


def run(args):
    script = f"""set -e
W="$HOME/{args.home}"
mkdir -p "$W/civil"
cd "{wsl_path('misc/wisp')}"
tar --exclude=native/target --exclude='native/*.node' --exclude=zig-client -cf - handoff.ts native bench \\
  | (cd "$W/civil" && rm -rf handoff.ts native bench && tar -xf -)
cd "$W/civil/native"
export CARGO_TARGET_DIR="$W/civil-target-test"
cargo clippy --all-targets -q 2>&1 | grep -E '^(error|warning)' | head -20 || true
cargo test -q 2>&1 | tail -40 || true
"""
    proc = subprocess.run(
        ["wsl.exe", "-d", args.distro, "-e", "bash", "-lc", script],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=1800,
    )
    return proc.stdout.decode("utf-8", "replace").replace("\0", "")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--distro", default="Debian")
    parser.add_argument("--home", default="wispbench")
    parser.add_argument("--log", default="")
    args = parser.parse_args()
    if not re.fullmatch(r"[\w.-]+", args.home) or not re.fullmatch(r"[\w.-]+", args.distro):
        parser.error("--home and --distro take a plain name")
    if args.log:
        with open(args.log, encoding="utf-8") as fh:
            return parse(fh.read())
    return parse(run(args))


if __name__ == "__main__":
    try:
        answer, code = main(), 0
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        answer, code = {"error": str(exc)}, 1
    print(json.dumps(answer))
    sys.exit(0 if code == 0 and answer.get("ok") else 1)
