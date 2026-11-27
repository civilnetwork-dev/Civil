#!/usr/bin/env python3
# /// block
# name = "anim-frames"
# summary = "Screenshot a UI animation at chosen times after a click, slowed down so each frame is exact."
# effects = "exec"
# example = ["--url", "http://localhost:5173/settings", "--click", "select", "--times", "60,180,300", "--out", "frames"]
# matches = ['getAnimations()', 'page.screenshot', 'currentTime']
#
# [returns]
# keys = ["frames", "slow", "clip"]
# doc = "frames lists the PNG paths written, one per time (ms of real, unslowed animation time)"
#
# [params]
# url = { type = "str", required = true, help = "Page to open" }
# click = { type = "str", required = true, help = "CSS selector of the element to click" }
# times = { type = "str", default = "60,180,300,450", help = "Comma-separated ms after the click, in real animation time" }
# out = { type = "path", required = true, help = "Folder for the PNG frames" }
# slow = { type = "int", default = 20, min = 1, help = "Slow-down factor applied to every animation" }
# width = { type = "int", default = 1366, help = "Viewport width" }
# height = { type = "int", default = 768, help = "Viewport height" }
# pad = { type = "int", default = 280, help = "Pixels around the clicked element to keep in each frame" }
# rise = { type = "int", default = 40, help = "Pixels above the clicked element to keep, for menus that open upward" }
# storage = { type = "str", default = "civil:setup-complete=1", help = "localStorage key=value pairs, comma-separated, set before load" }
# until = { type = "str", default = "networkidle", help = "Playwright load state to wait for; use load on pages that keep the network busy" }
# css = { type = "str", default = "", help = "Extra CSS injected before the click, e.g. slowed ::picker(select) timings" }
# sheet = { type = "path", default = "", help = "Also write every frame into one labelled contact sheet PNG here (needs Pillow)" }
# cols = { type = "int", default = 4, min = 1, help = "Frames per row on the contact sheet" }
#
# [provenance]
# created = "2026-11-21"
# source = "local"
#
# [stamp]
# state = "quarantined"
# ///
"""Frame-exact captures of click-triggered animations: document animations
run at 1/--slow speed via Animation.playbackRate and frames are taken on the
wall clock. ::picker(select) animations are invisible to getAnimations(), so
pass their slowed timings with --css."""
import argparse
import json
import os
import sys
import time

SLOW_JS = """s => {
  for (const a of document.getAnimations()) a.playbackRate = 1 / s;
}"""


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--url", required=True)
    p.add_argument("--click", required=True)
    p.add_argument("--times", default="60,180,300,450")
    p.add_argument("--out", required=True)
    p.add_argument("--slow", type=int, default=20)
    p.add_argument("--width", type=int, default=1366)
    p.add_argument("--height", type=int, default=768)
    p.add_argument("--pad", type=int, default=280)
    p.add_argument("--rise", type=int, default=40)
    p.add_argument("--storage", default="civil:setup-complete=1")
    p.add_argument("--css", default="")
    p.add_argument("--until", default="networkidle")
    p.add_argument("--sheet", default="")
    p.add_argument("--cols", type=int, default=4)
    a = p.parse_args()
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print(json.dumps({"error": "python playwright not installed"}))
        return 1
    times = sorted(int(t) for t in a.times.split(",") if t.strip())
    os.makedirs(a.out, exist_ok=True)
    pairs = [kv.split("=", 1) for kv in a.storage.split(",") if "=" in kv]
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="chrome")
        pg = b.new_page(viewport={"width": a.width, "height": a.height})
        pg.add_init_script(
            "".join(f"localStorage.setItem({json.dumps(k)}, {json.dumps(v)});" for k, v in pairs)
        )
        pg.goto(a.url, wait_until=a.until)
        el = pg.locator(a.click).first
        el.scroll_into_view_if_needed()
        box = el.bounding_box()
        if not box:
            print(json.dumps({"error": f"no box for {a.click}"}))
            return 1
        if a.css:
            # The picker's animations are invisible to getAnimations(), so
            # their slowed timings come in as CSS.
            pg.add_style_tag(content=a.css)
        top = max(0, box["y"] - a.rise)
        clip = {
            "x": max(0, box["x"] - a.pad),
            "y": top,
            "width": min(a.width, box["width"] + 2 * a.pad),
            "height": min(a.height - top, a.pad + 160 + a.rise),
        }
        el.click()
        t0 = time.monotonic()
        pg.evaluate(SLOW_JS, a.slow)
        frames = []
        for t in times:
            wait = t0 + t * a.slow / 1000 - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            pg.evaluate(SLOW_JS, a.slow)
            path = os.path.join(a.out, f"t{t:04d}.png")
            pg.screenshot(path=path, clip=clip)
            frames.append(path)
        b.close()
    out = {"frames": frames, "slow": a.slow, "clip": clip}
    if a.sheet:
        out["sheet"] = contact_sheet(frames, times, a.sheet, a.cols)
    print(json.dumps(out))
    return 0


def contact_sheet(frames, times, path, cols):
    """Tile the frames left to right, each labelled with its time in ms."""
    from PIL import Image, ImageDraw

    tiles = [Image.open(f) for f in frames]
    w, h = tiles[0].size
    rows = -(-len(tiles) // cols)
    sheet = Image.new("RGB", (cols * w, rows * h), "white")
    for i, (tile, t) in enumerate(zip(tiles, times)):
        x, y = (i % cols) * w, (i // cols) * h
        sheet.paste(tile, (x, y))
        ImageDraw.Draw(sheet).text((x + 6, y + 4), f"{t}ms", fill="yellow")
    sheet.save(path)
    return path


if __name__ == "__main__":
    sys.exit(main())
