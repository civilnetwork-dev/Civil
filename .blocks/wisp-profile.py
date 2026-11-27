#!/usr/bin/env python3
# /// block
# name = "wisp-profile"
# summary = "Profile one finalwisp wbench case against a Wisp server in WSL with perf: the hottest symbols."
# effects = "exec"
# example = ["--report", "$FIXTURES/report.txt", "--top", "3"]
# matches = ['perf record', 'perf report']
#
# [returns]
# keys = ["ok", "server", "case", "rate", "cpu", "top"]
# doc = "top lists the symbols with the most user-space samples (percent, symbol, object; kernel samples need root); cpu = the server's user and system CPU seconds and its threads' voluntary (ctx_switches) and involuntary (preempted) switches over the load; rate = wbench's result line"
#
# [params]
# server = { type = "str", default = "civil", help = "civil (the engine, direct mode), civil-front (relay + takeover) or finalwisp" }
# test = { type = "str", default = "download", help = "wbench test: upload, download, echo, rr, churn" }
# conns = { type = "int", default = 10, min = 1, max = 1000, help = "WebSocket connections" }
# streams = { type = "int", default = 10, min = 1, max = 1000, help = "Streams per connection" }
# size = { type = "int", default = 0, min = 0, max = 1048576, help = "DATA payload size (0 = wbench's default)" }
# seconds = { type = "int", default = 6, min = 2, max = 60, help = "Seconds of load (perf records all of them)" }
# top = { type = "int", default = 25, min = 1, max = 60, help = "Symbols to list" }
# build = { type = "int", default = 1, min = 0, max = 1, help = "1: copy misc/wisp into WSL and build an unstripped engine first" }
# distro = { type = "str", default = "Debian", help = "WSL distribution" }
# home = { type = "str", default = "wispbench", help = "Directory under the WSL home: fw/ (built finalwisp), perfpkg/ (perf)" }
# report = { type = "path", default = "", help = "Parse this saved perf report instead of running" }
#
# [provenance]
# created = "2026-11-25"
# source = "local"
#
# [stamp]
# verified = "e0c0109dcf71"
# ///
"""Profile a Wisp server under one load (misc/wisp/bench/README.md, perf in ~/<home>/perfpkg)."""
import argparse
import json
import os
import re
import subprocess
import sys

TESTS = ("upload", "download", "echo", "rr", "churn")
TARGET = {"upload": "sink", "download": "source", "echo": "echo", "rr": "echo", "churn": "echo"}
# perf report --stdio --no-children --sort dso,sym line: overhead, object, symbol
ROW = re.compile(r"^\s*([\d.]+)%\s+(\S+)\s+\[\.\]\s+(.+?)\s*$")
CPU = re.compile(r"^CPU user=(\d+) sys=(\d+) vcs=(\d+) nvcs=(\d+)$", re.M)


def wsl_path(path):
    full = os.path.abspath(path).replace("\\", "/")
    drive = re.match(r"^([A-Za-z]):/(.*)$", full)
    return f"/mnt/{drive[1].lower()}/{drive[2]}" if drive else full


def parse(text, top):
    rows = []
    for line in text.splitlines():
        m = ROW.match(line)
        if m:
            rows.append({"pct": float(m[1]), "sym": m[3][:90], "obj": m[2][:40]})
    return rows[:top]


def run(args):
    build = ""
    if args.build:
        build = f"""
cd "{wsl_path('misc/wisp')}"
tar --exclude=native/target --exclude='native/*.node' --exclude=zig-client -cf - handoff.ts native bench \\
  | (cd "$W/civil" && rm -rf handoff.ts native bench && tar -xf -)
find "$W/civil" -type f \\( -name '*.ts' -o -name '*.js' -o -name '*.json' \\) -exec sed -i 's/\\r$//' {{}} +
cd "$W/civil/native"
CARGO_PROFILE_RELEASE_STRIP=false CARGO_PROFILE_RELEASE_DEBUG=line-tables-only \\
  CARGO_TARGET_DIR="$W/civil-target-prof" cargo build --release -q 2>&1 | tail -5 >&2
cp "$W/civil-target-prof/release/libwisp_server_fast.so" wisp-server-fast.linux-x64-gnu.node
"""
    start = {
        "civil": 'node --no-warnings "$W/civil/bench/serve.ts" 6201 direct',
        "civil-front": 'node --no-warnings "$W/civil/bench/serve.ts" 6201 front',
        "finalwisp": '"$W/fw/server/target/release/finalwisp" --port 6201 --allow-loopback --allow-private',
    }[args.server]
    size = f"--size {args.size}" if args.size else ""
    script = f"""set -e
W="$HOME/{args.home}"
. "$W/perfpkg/env.sh"
P="$W/perfpkg/root/usr/bin/perf"
B="$W/fw/bench/target/release/wbench"
test -x "$P" -a -x "$B" || {{ echo MISSING; exit 3; }}
mkdir -p "$W/civil"
{build}
cleanup() {{ kill $SRV $TGT 2>/dev/null || true; }}
trap cleanup EXIT
"$B" target --port 6202 --mode {TARGET[args.test]} >/dev/null 2>&1 & TGT=$!
{start} >/dev/null 2>&1 & SRV=$!
sleep 1.5
snap() {{
  awk '{{printf "%s %s ", $14, $15}}' /proc/$SRV/stat
  cat /proc/$SRV/task/*/status | awk '/^voluntary_ctxt/{{v+=$2}} /^nonvoluntary_ctxt/{{n+=$2}} END{{print v, n}}'
}}
read U0 S0 V0 N0 < <(snap)
"$P" record -q -e cpu-clock:u -F 2999 -p $SRV -o "$W/perf.data" -- sleep {args.seconds + 1} >/dev/null 2>&1 &
PR=$!
"$B" run --url ws://127.0.0.1:6201/ --target 127.0.0.1:6202 --test {args.test} --conns {args.conns} \\
  --streams {args.streams} {size} --duration {args.seconds} --warmup 1 2>&1 | grep -iE 'MiB/s|req/s|rps|streams/s' | head -3
wait $PR || true
read U1 S1 V1 N1 < <(snap)
echo "CPU user=$((U1 - U0)) sys=$((S1 - S0)) vcs=$((V1 - V0)) nvcs=$((N1 - N0))"
"$P" report -i "$W/perf.data" --stdio --no-children --sort dso,sym 2>/dev/null | grep -v '^#' | grep '%' | head -80
"""
    proc = subprocess.run(
        ["wsl.exe", "-d", args.distro, "-e", "bash", "-lc", script],
        stdin=subprocess.DEVNULL, capture_output=True, timeout=1800,
    )
    out = proc.stdout.decode("utf-8", "replace").replace("\0", "")
    if "MISSING" in out:
        raise ValueError(f"no perf in ~/{args.home}/perfpkg or no wbench in ~/{args.home}/fw")
    rate = next((l.strip()[:160] for l in out.splitlines() if "MiB/s" in l or "req/s" in l), "")
    cpu = CPU.search(out)
    if not cpu:
        return rate, out, None
    return rate, out, {"user_s": int(cpu[1]) / 100, "sys_s": int(cpu[2]) / 100, "ctx_switches": int(cpu[3]), "preempted": int(cpu[4])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", default="civil", choices=("civil", "civil-front", "finalwisp"))
    parser.add_argument("--test", default="download", choices=TESTS)
    parser.add_argument("--conns", type=int, default=10)
    parser.add_argument("--streams", type=int, default=10)
    parser.add_argument("--size", type=int, default=0)
    parser.add_argument("--seconds", type=int, default=6)
    parser.add_argument("--top", type=int, default=25)
    parser.add_argument("--build", type=int, default=1, choices=(0, 1))
    parser.add_argument("--distro", default="Debian")
    parser.add_argument("--home", default="wispbench")
    parser.add_argument("--report", default="")
    args = parser.parse_args()
    if not re.fullmatch(r"[\w.-]+", args.home) or not re.fullmatch(r"[\w.-]+", args.distro):
        parser.error("--home and --distro take a plain name")
    if not (1 <= args.conns <= 1000 and 1 <= args.streams <= 1000 and 2 <= args.seconds <= 60 and 1 <= args.top <= 60):
        parser.error("a number is out of range")
    case = f"{args.test} {args.conns}x{args.streams}"
    if args.report:
        with open(args.report, encoding="utf-8") as fh:
            return {"ok": True, "server": args.server, "case": case, "rate": "", "cpu": None, "top": parse(fh.read(), args.top)}
    rate, out, cpu = run(args)
    return {"ok": True, "server": args.server, "case": case, "rate": rate, "cpu": cpu, "top": parse(out, args.top)}


if __name__ == "__main__":
    try:
        answer, code = main(), 0
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        answer, code = {"error": str(exc)}, 1
    print(json.dumps(answer))
    sys.exit(code)
