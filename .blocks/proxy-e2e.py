#!/usr/bin/env python3
# /// block
# name = "proxy-e2e"
# summary = "Headless Chrome on a running Civil server: transports, a proxied frame, leaked engine names."
# effects = "exec"
# example = ["--dry", "1"]
# matches = ['scramjetReady', 'createFrame\(', 'sync_playwright']
#
# [returns]
# keys = ["ok", "checks", "leaks", "errors"]
# doc = "checks: scramjetError, each transport's status and bytes for --url, the proxied frame's title and root classes (or where it stopped), crashed (what ended the tab early: crash is its renderer dying, Chrome's Aw, Snap; ok needs none). leaks: upstream engine names a filter extension can read (window properties of the page and the frame, IndexedDB and Cache Storage names, localStorage keys, the frame's name, DOM attribute names, script URLs with iboss engine tokens); ok needs no leak. Start the server first (civil-filter-research live-probe.md): Postgres and Redis are not needed"
#
# [params]
# origin = { type = "str", default = "http://127.0.0.1:9876", help = "Civil server to drive" }
# url = { type = "str", default = "https://example.com/", help = "Page to fetch and proxy" }
# transports = { type = "str", default = "epoxy@2,epoxy,libcurl,bare", help = "Comma-separated transport keys (misc/config/scramjet/scramjetInit.ts)" }
# channel = { type = "str", default = "chrome", help = "Playwright browser channel; empty for bundled Chromium" }
# timeout = { type = "int", default = 120, min = 30, max = 600, help = "Seconds for the whole check" }
# via = { type = "str", default = "frame", help = "frame: a controller frame of its own; ui: type --url into the address bar and press Enter, as a student would; direct: load --url itself, unproxied, as the control" }
# expr = { type = "str", default = "", help = "JavaScript expression evaluated in the page afterwards; its value lands in checks.expr" }
# shot = { type = "path", default = "", help = "Save a screenshot of the page here (.playwright-mcp/ is gitignored)" }
# viewport = { type = "str", default = "1366x768", help = "WIDTHxHEIGHT; AGENTS.md checks UI at 1366x768 and 390x844" }
# headed = { type = "int", default = 0, min = 0, max = 2, help = "1: a real Chrome window, kept off screen; Google and others serve HeadlessChrome a lighter page. 2: on screen, where Chrome decodes and paints video (an occluded window gets its video track switched off)" }
# errors = { type = "int", default = 8, min = 1, max = 200, help = "How many console and page errors to return" }
# profile = { type = "path", default = "", help = "Persistent Chrome profile folder: Chrome as a student has it, with its own features, field trials and hang monitor, which Playwright turns off. The first run fetches the field trial seed, later runs apply it" }
# args = { type = "str", default = "", help = "Extra Chrome switches, shell-quoted (forward slashes in paths), e.g. --variations-test-seed-path=<seed.json> for a field trial seed fetched from clientservices.googleapis.com" }
# exe = { type = "path", default = "", help = "Chrome binary to drive instead of --channel: a Chromium snapshot (chromium-browser-snapshots) logs the CHECK an official build crashes on silently" }
# frames = { type = "int", default = 0, min = 0, max = 1, help = "1: checks.frames lists the frames attached when the tab ended, each as [site URL, parent's], proxied addresses decoded" }
# init = { type = "str", default = "", help = "JavaScript run first in every frame, the proxied ones included, before the site and the engine: e.g. switch an API off to find what a crash needs" }
# bare = { type = "int", default = 0, min = 0, max = 1, help = "1 (--via frame): remove Civil's own page, its elements and styles, before opening the frame, to tell the engine's faults from the UI's" }
# media = { type = "int", default = 0, min = 0, max = 1, help = "1: checks.media holds each media player's properties (decoder, codec, size) and its last --errors messages, errors and events, from CDP's Media domain, so they survive a crash" }
# click = { type = "str", default = "", help = "CSS selector clicked in the proxied frame after the checks, as a student would (a video thumbnail), before --watch" }
# watch = { type = "int", default = 0, min = 0, max = 600, help = "Seconds to keep the page open after the checks, media allowed to autoplay; checks.crashed names what ended the tab early" }
# dry = { type = "int", default = 0, min = 0, max = 1, help = "1: only check that Playwright imports" }
#
# [provenance]
# created = "2026-11-28"
# source = "local"
#
# [stamp]
# verified = "86a180e468df"
# ///
"""Real-browser proof that the proxy engine works on a Civil server and leaks no upstream names."""
import argparse
import json
import shlex
import sys
import urllib.parse

# One async function the page runs. The names are the upstream ones the rename
# table in misc/runtimeScripts.ts must cover; Civil's own window.scramjet* do not match.
CHECKS = r"""async ([url, keys, via, bare]) => {
  const out = { transports: {} };
  const timed = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timed out")), ms))]);
  await timed(window.scramjetReady, 60000);
  out.scramjetError = window.scramjetError ? String(window.scramjetError) : null;
  for (const key of keys) {
    try {
      const t = await window.__civilGetTransport(key);
      const r = await timed(t.request(new URL(url), "GET", null, [], undefined), 30000);
      out.transports[key] = { status: r.status, bytes: (await new Response(r.body).text()).length };
    } catch (e) { out.transports[key] = { error: String(e) }; }
  }
  // "frame": a controller frame of its own; "ui": whichever tab the address bar sent there
  let f = null;
  if (via === "frame") {
    // nothing of Civil's own page left around the frame: its elements, styles and SVG filters
    if (bare) for (const n of [...document.body.children, ...document.querySelectorAll("style, link[rel=stylesheet]")]) n.remove();
    f = document.createElement("iframe");
    // as big as a tab's: a site lays out (and YouTube builds its player) for the size it gets
    f.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483647";
    document.body.append(f);
    window.scramjet.createFrame(f).go(url);
  }
  let where = "", doc = null;
  for (let i = 0; i < 150 && !doc; i++) {
    await new Promise(r => setTimeout(r, 300));
    for (const c of f ? [f] : document.querySelectorAll("iframe")) {
      try {
        where = c.contentWindow.location.href;
        const d = c.contentDocument;
        if (d && new URL(where).pathname.startsWith("/_p/") && d.readyState === "complete") { doc = d; f = c; break; }
      } catch (e) { where = "cross-origin: " + e.name; }
    }
  }
  // the root's classes: most sites' scripts set some (js, client-js), so they ran
  out.frame = doc ? { title: doc.title, html: doc.documentElement.className.slice(0, 60) } : { where };
  // what a content script reads: real storage and DOM, so this realm's own functions
  const engine = /\$scram|scramjet[-_$]|__scramjet|bare-?mux/i;
  const tokens = /ultraviolet|uv\.(sw|bundle|config)|wisp|scramjet|bare-?mux|corrosion|rammerhead|eclipse-proxy|meteorproxy|mercuryworkshop/i;
  const leaks = [];
  const scan = (label, w, d) => {
    for (const n of Object.getOwnPropertyNames(w)) if (engine.test(n)) leaks.push(`${label} window.${n}`);
    for (const el of Document.prototype.querySelectorAll.call(d, "*")) {
      for (const a of Element.prototype.getAttributeNames.call(el))
        if (engine.test(a)) leaks.push(`${label} attribute ${a}`);
      const src = el.localName === "script" && Element.prototype.getAttribute.call(el, "src");
      if (src && tokens.test(src)) leaks.push(`${label} script ${src.slice(0, 120)}`);
    }
  };
  scan("page", window, document);
  if (doc) scan("frame", f.contentWindow, doc);
  if (f && engine.test(f.name)) leaks.push(`frame name ${f.name}`);
  for (const db of (await indexedDB.databases?.()) ?? []) if (engine.test(db.name)) leaks.push(`indexedDB ${db.name}`);
  for (const c of await caches.keys()) if (engine.test(c)) leaks.push(`cache ${c}`);
  for (const k of Object.keys(localStorage)) if (engine.test(k)) leaks.push(`localStorage ${k}`);
  out.storage = { caches: await caches.keys(), indexedDB: ((await indexedDB.databases?.()) ?? []).map(d => d.name) };
  return { checks: out, leaks: [...new Set(leaks)] };
}"""

# Switches Playwright adds that turn off what a student's Chrome has on: its
# field trials (and the background fetch of their seed), hang monitor, renderer
# backgrounding and crash handler, and the automation flag sites can read.
CHROME_OWN = [
    "--disable-field-trial-config",
    "--disable-background-networking",
    "--disable-hang-monitor",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-component-update",
    "--disable-ipc-flooding-protection",
    "--disable-breakpad",
    "--enable-automation",
]

def site_url(url):
    """A proxied frame's real address: misc/config/shared/xorCodec.ts decode() on its last path segment."""
    path = urllib.parse.urlsplit(url).path
    if not path.startswith("/_p/"):
        return url
    seg = [s for s in path[len("/_p/"):].split("/") if s][-1:] or [""]
    seg, codes, i = seg[0], [], 0
    while i < len(seg):
        if seg[i] == "%" and i + 2 < len(seg):
            codes.append(int(seg[i + 1 : i + 3], 16))
            i += 3
        else:
            codes.append(ord(seg[i]))
            i += 1
    return urllib.parse.unquote("".join(chr(c ^ 2 if n % 2 else c) for n, c in enumerate(codes)))


# A returning visitor (no /setup), in the top page only: proxied frames keep their own storage.
VISITOR = """if (window.top === window) {
  localStorage.setItem("civil:setup-complete", "true");
  localStorage.setItem("transport", %s);
}"""


def run(a):
    from playwright.sync_api import sync_playwright

    keys = [k for k in a.transports.split(",") if k]
    width, height = (int(n) for n in a.viewport.split("x"))
    errors = []
    with sync_playwright() as p:
        off_screen = ["--window-position=-32000,-32000"] if a.headed == 1 else []
        # a watched page plays its video as a click would let it
        autoplay = ["--autoplay-policy=no-user-gesture-required"] if a.watch else []
        autoplay += shlex.split(a.args)
        launch = {"channel": a.channel or None, "headless": not a.headed}
        if a.exe:
            launch = {"executable_path": a.exe, "headless": not a.headed}
        viewport = {"width": width, "height": height}
        crashed = []
        if a.profile:
            # The last --disable-features wins, so this one lifts Playwright's list;
            # and the renderer runs sandboxed, under the limits Chrome sets it.
            ctx = p.chromium.launch_persistent_context(
                a.profile,
                **launch,
                chromium_sandbox=True,
                args=off_screen + autoplay + ["--disable-features=Playwright"],
                ignore_default_args=CHROME_OWN,
                viewport=viewport,
            )
            ctx.on("close", lambda _: crashed.append("browser gone"))
            close = ctx.close
        else:
            browser = p.chromium.launch(**launch, args=off_screen + autoplay)
            browser.on("disconnected", lambda _: crashed.append("browser gone"))
            ctx = browser.new_context(viewport=viewport)
            close = browser.close
        try:
            page = ctx.new_page()
            page.set_default_timeout(a.timeout * 1000)
            page.on("crash", lambda _: crashed.append("crash"))
            page.on("close", lambda _: crashed.append("close"))
            # the stack's top frame says whose code threw: the engine's or the site's
            page.on("pageerror", lambda e: errors.append((e.stack or str(e))[:400]))
            # a failed load's text names no URL: its location does
            def on_console(m):
                where = (m.location or {}).get("url", "")
                if m.type == "error":
                    errors.append((m.text[:300] + (f" @ {where[:300]}" if where else "")))

            page.on("console", on_console)
            if a.init:  # first in every frame, before the site and the engine
                ctx.add_init_script(a.init)
            live = {}  # frame: [site URL, its parent's], while attached
            if a.frames:
                def seen(f):
                    live[f] = [site_url(f.url)[:160], site_url(f.parent_frame.url)[:80] if f.parent_frame else None]
                page.on("frameattached", seen)
                page.on("framenavigated", seen)
                page.on("framedetached", lambda f: live.pop(f, None))
            media = {}
            if a.media:  # CDP's Media domain: what each player said, kept here past a crash
                cdp = ctx.new_cdp_session(page)
                cdp.on("Media.playerPropertiesChanged", lambda e: media.setdefault(e["playerId"], {}).update(
                    {p["name"]: p["value"][:120] for p in e["properties"]}))
                for kind in ("playerMessagesLogged", "playerErrorsRaised", "playerEventsAdded"):
                    field = {"playerMessagesLogged": "messages", "playerErrorsRaised": "errors", "playerEventsAdded": "events"}[kind]
                    cdp.on(f"Media.{kind}", lambda e, field=field: media.setdefault(e["playerId"], {}).setdefault(field, []).extend(
                        json.dumps(x)[:240] for x in e[field]))
                cdp.send("Media.enable")
            if a.via == "direct":  # the control: the site itself, no proxy
                page.goto(a.url, wait_until="load")
                page.wait_for_timeout(5000)
                frame = {"title": page.title()}
                result = {"checks": {"scramjetError": None, "transports": {}, "frame": frame}, "leaks": []}
            else:
                ctx.add_init_script(VISITOR % json.dumps(keys[0] if keys else "epoxy"))
                page.goto(a.origin.rstrip("/") + "/", wait_until="load")
                page.wait_for_function("() => !!window.scramjetReady")
                if a.via == "ui":  # as a student would: src/components/ui/UrlBar.tsx
                    bar = page.get_by_label("Address bar").first
                    bar.fill(a.url)
                    bar.press("Enter")
                try:
                    result = page.evaluate(CHECKS, [a.url, keys, a.via, bool(a.bare)])
                except Exception:
                    if not crashed:
                        raise
                    result = {"checks": {"scramjetError": None, "transports": {}, "frame": {}}, "leaks": []}
            if a.click and not crashed:
                # the site's top document: the page itself unproxied, else a proxied frame whose parent is not one;
                # a tab's frame can reach Playwright after the checks saw it
                frame = None
                for _ in range(100):
                    frame = page.main_frame if a.via == "direct" else next(
                        (f for f in page.frames if "/_p/" in f.url and "/_p/" not in f.parent_frame.url), None
                    )
                    if frame:
                        break
                    page.wait_for_timeout(300)
                if not frame:
                    raise RuntimeError(f"no proxied frame to click {a.click} in")
                frame.locator(a.click).first.click()
            if a.watch and not crashed:
                try:
                    page.wait_for_timeout(a.watch * 1000)
                except Exception as e:  # a dead tab or browser ends the watch
                    crashed.append(type(e).__name__)
            if a.expr and not crashed:
                result["checks"]["expr"] = page.evaluate(a.expr)
            if a.shot and not crashed:
                page.screenshot(path=a.shot)
        finally:
            # before closing it ourselves, which fires the same events
            ended = list(dict.fromkeys(crashed))
            frames = list(live.values())
            if "browser gone" not in ended:
                close()
    checks = result["checks"]
    checks["crashed"] = ended
    if a.frames:  # the frames there were when the tab ended, each with its parent
        checks["frames"] = frames[: a.errors]
    if a.media:  # the last of each player's log is what it did before the end
        checks["media"] = {k: {**v, **{f: v[f][-a.errors:] for f in ("messages", "errors", "events") if f in v}}
                           for k, v in media.items()}
    ok = (
        not ended
        and not checks["scramjetError"]
        and all(t.get("status") == 200 for t in checks["transports"].values())
        and bool(checks["frame"].get("title"))
        and not result["leaks"]
    )
    return {"ok": ok, "checks": checks, "leaks": result["leaks"], "errors": errors[: a.errors]}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--origin", default="http://127.0.0.1:9876")
    p.add_argument("--url", default="https://example.com/")
    p.add_argument("--transports", default="epoxy@2,epoxy,libcurl,bare")
    p.add_argument("--channel", default="chrome")
    p.add_argument("--timeout", type=int, default=120)
    p.add_argument("--via", choices=["frame", "ui", "direct"], default="frame")
    p.add_argument("--expr", default="")
    p.add_argument("--shot", default="")
    p.add_argument("--viewport", default="1366x768")
    p.add_argument("--headed", type=int, default=0)
    p.add_argument("--errors", type=int, default=8)
    p.add_argument("--profile", default="")
    p.add_argument("--args", default="")
    p.add_argument("--media", type=int, default=0)
    p.add_argument("--bare", type=int, default=0)
    p.add_argument("--init", default="")
    p.add_argument("--frames", type=int, default=0)
    p.add_argument("--exe", default="")
    p.add_argument("--click", default="")
    p.add_argument("--watch", type=int, default=0)
    p.add_argument("--dry", type=int, default=0)
    a = p.parse_args()
    try:
        if a.dry:
            import playwright.sync_api  # noqa: F401

            out = {"ok": True, "checks": None, "leaks": [], "errors": []}
        else:
            out = run(a)
    except Exception as e:  # one JSON answer, whatever failed
        print(json.dumps({"error": f"{type(e).__name__}: {e}"[:500]}))
        sys.exit(1)
    print(json.dumps(out))
    sys.exit(0 if out.get("ok") else 1)


if __name__ == "__main__":
    main()
