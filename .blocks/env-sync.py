#!/usr/bin/env python3
# /// block
# name = "env-sync"
# summary = "Required env vars in .env.schema missing from compose app env or the vitest placeholders."
# effects = "read"
# example = ["--schema", "$FIXTURES/schema.txt", "--compose", "$FIXTURES/compose.yml.txt", "--setup", "$FIXTURES/setup.ts.txt"]
# matches = ['@required', 'TEST_ENV_DEFAULTS']
#
# [returns]
# keys = ["ok", "required", "missing"]
# doc = "required is the schema's unconditionally @required items in order; missing maps each other file to the required names it lacks and is empty when ok"
#
# [params]
# schema = { type = "path", default = ".env.schema", help = "Varlock schema; items marked @required (not @required=...) count" }
# compose = { type = "path", default = "docker-compose.yml", help = "Compose file whose app service environment counts" }
# setup = { type = "path", default = "vitest.config.ts", help = "File declaring the TEST_ENV_DEFAULTS placeholders" }
#
# [provenance]
# created = "2026-11-11"
# source = "local"
#
# [stamp]
# verified = "4807819a3b1f"
# ///
"""Check the three places AGENTS.md says must list the same required env vars."""
import argparse
import json
import re
import sys

ITEM = re.compile(r"^([A-Z][A-Z0-9_]*)=")
# `@required=forEnv(...)` is conditional, so only a bare `@required` counts.
REQUIRED = re.compile(r"@required(?!=)\b")
APP_SERVICE = re.compile(r"(?ms)^  app:\n(.*?)(?=^  \S|\Z)")
YAML_KEY = re.compile(r"(?m)^\s{4,}([A-Z][A-Z0-9_]*):")
TEST_DEFAULTS = re.compile(r"TEST_ENV_DEFAULTS[^=]*=\s*\{(.*?)\n\};", re.S)
OBJECT_KEY = re.compile(r"(?m)^\s+([A-Z][A-Z0-9_]*):")


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def required_names(text):
    """Schema items whose decorator comments, since the last item, say @required."""
    names, required = [], False
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            required = required or bool(REQUIRED.search(stripped))
            continue
        match = ITEM.match(stripped)
        if match:
            if required:
                names.append(match.group(1))
            required = False
        elif not stripped:
            required = False
    if not names:
        raise ValueError("no @required items found in the schema")
    return names


def compose_keys(text):
    """Upper-case keys inside the compose `app` service."""
    match = APP_SERVICE.search(text)
    return set(YAML_KEY.findall(match.group(1))) if match else set()


def setup_keys(text):
    match = TEST_DEFAULTS.search(text)
    return set(OBJECT_KEY.findall(match.group(1))) if match else set()


def check(args):
    required = required_names(read(args.schema))
    found = {
        args.compose: compose_keys(read(args.compose)),
        args.setup: setup_keys(read(args.setup)),
    }
    missing = {}
    for path, keys in found.items():
        absent = [name for name in required if name not in keys]
        if absent:
            missing[path] = absent
    return {"ok": not missing, "required": required, "missing": missing}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--schema", default=".env.schema", help="Varlock schema")
    parser.add_argument("--compose", default="docker-compose.yml", help="Compose file with the app service")
    parser.add_argument("--setup", default="vitest.config.ts", help="File declaring TEST_ENV_DEFAULTS")
    return check(parser.parse_args())


if __name__ == "__main__":
    try:
        answer, code = main(), 0
    except (OSError, ValueError) as exc:
        answer, code = {"error": str(exc)}, 1
    print(json.dumps(answer))
    sys.exit(code)
