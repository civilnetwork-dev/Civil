/**
 * Civil as an Isolated Web App, end to end (the iwa-e2e block):
 * `bun misc/wisp/browser/e2e.ts [bundle] [url] [--all]` installs the bundle
 * (`bun run build:iwa`) in headless Chrome, opens the browser page as a
 * returning visitor would, fetches `url` through the engine with epoxy and
 * libcurl, loads it in a proxied frame, and checks that the frame may not
 * open a socket. Then the server's API as the app answers it: suggestions
 * and a favicon, the anonymous session Civil's server gave the page, and a
 * restricted site refused. Prints one JSON object; `--all` keeps every page
 * message and counts each one.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { evaluate, launch, openApp, type DevToolsEvent } from "./chrome";

const args = process.argv.slice(2).filter(a => a !== "--all");
const all = process.argv.includes("--all");
const [bundle = "dist/civil.swbn", url = "https://example.com/"] = args;

/** What the browser page runs: one async expression, its result an object. */
const CHECKS = `(async () => {
  const url = ${JSON.stringify(url)}, out = {};
  const timed = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("timed out")), ms))]);
  await timed(window.scramjetReady, 60000);
  out.scramjetError = window.scramjetError ? String(window.scramjetError) : null;
  for (const key of ["epoxy@2", "libcurl"]) {
    try {
      const t = await window.__civilGetTransport(key);
      const r = await timed(t.request(new URL(url), "GET", null, [], undefined), 30000);
      out[key] = { status: r.status, bytes: (await new Response(r.body).text()).length };
    } catch (e) { out[key] = { error: String(e) }; }
  }
  const sockets = async w => {
    try {
      const s = new w.TCPSocket("127.0.0.1", 9);
      try { await timed(s.opened, 3000); return "opened"; } catch { return "constructed"; }
    } catch (e) { return e.name || String(e); }
  };
  out.app = { sockets: await sockets(window) };
  // the server's API, which the app's window answers (misc/config/scramjet/isolatedApi.ts)
  const api = (path, init) => timed(fetch(path, init), 30000);
  try {
    const r = await api("/suggestions", { method: "POST", body: JSON.stringify({ q: "wikipedia" }) });
    out.suggestions = ((await r.json()).suggestions ?? []).length;
  } catch (e) { out.suggestions = String(e); }
  try {
    // a site with a favicon: gstatic answers 404 for one without
    const r = await api("/api/favicon?size=32&url=" + encodeURIComponent("https://www.wikipedia.org/"));
    out.favicon = { status: r.status, type: r.headers.get("content-type") };
  } catch (e) { out.favicon = { error: String(e) }; }
  // __root.tsx signs in anonymously as the page loads, at Civil's server
  const said = async r => ({ status: r.status, body: (await r.text()).slice(0, 200) });
  let session = {};
  for (const end = Date.now() + 30000; !session.user && Date.now() < end; ) {
    try {
      const r = await timed(fetch("/api/auth/get-session"), 10000);
      session = { status: r.status, user: (await r.json())?.user ?? null };
    } catch (e) { session = { error: String(e) }; }
    if (!session.user) await new Promise(r => setTimeout(r, 500));
  }
  out.session = session.user
    ? { anonymous: session.user.isAnonymous === true }
    : {
        ...session,
        signIn: await api("/api/auth/sign-in/anonymous", { method: "POST" }).then(said, e => String(e)),
        // the names only: the values are the session
        jar: Object.keys(JSON.parse(localStorage.getItem("civil:api-cookies") ?? "{}")),
        after: await api("/api/auth/get-session").then(said, e => String(e)),
      };
  const [restricted] = await (await fetch("/_iwa/blocked.json")).json();
  out.restricted = (await fetch(window.scramjet.encodeUrl("https://" + restricted + "/"))).status;
  // as a tab loads one (src/lib/SearchBar.ts): the controller's frame
  const f = document.createElement("iframe");
  document.body.append(f);
  window.scramjet.createFrame(f).go(url);
  let where = "", doc = null;
  for (let i = 0; i < 150 && !doc; i++) {
    await new Promise(r => setTimeout(r, 300));
    try {
      where = f.contentWindow.location.href;
      const d = f.contentDocument;
      if (d && new URL(where).pathname.startsWith("/_p/") && d.readyState === "complete") doc = d;
    } catch (e) { where = "cross-origin: " + e.name; }
  }
  out.frame = doc ? { title: doc.title, sockets: await sockets(f.contentWindow) } : { where };
  return out;
})()`;

const ERRORS =
    /Content Security Policy|Trusted ?Type|Refused to|Uncaught|TypeError|wisp/i;

/**
 * A console call's text. The engine's logger writes `%c<caller>%c <message>`,
 * where the caller can be a whole stack, then one CSS string per `%c`: keep
 * the message.
 */
function consoleText(values: any[]): string {
    const [format = "", ...rest] = values.map(a =>
        String(a.value ?? a.description ?? ""),
    );
    const styles = format.match(/%c/g)?.length ?? 0;
    return [
        format.replace(/^%c[\s\S]*?%c ?/, "").replaceAll("%c", ""),
        ...rest.slice(styles),
    ].join(" ");
}

function texts(events: DevToolsEvent[]): string[] {
    return events.flatMap(({ method, params: p }) => {
        if (method === "Runtime.exceptionThrown")
            return [
                p.exceptionDetails?.exception?.description ??
                    p.exceptionDetails?.text ??
                    "",
            ];
        if (method === "Log.entryAdded") return [p.entry?.text ?? ""];
        if (method === "Runtime.consoleAPICalled")
            return [consoleText(p.args ?? [])];
        return [];
    });
}

function messages(events: DevToolsEvent[]): string[] {
    const every = texts(events);
    const kept = all ? every : every.filter(t => ERRORS.test(t));
    return kept.slice(0, all ? 40 : 8).map(t => t.slice(0, 300));
}

/** `--all`: how often each message came, by its first 80 characters. */
function counts(events: DevToolsEvent[]): Record<string, number> {
    const tally: Record<string, number> = {};
    for (const t of texts(events)) {
        const key = t.slice(0, 80);
        tally[key] = (tally[key] ?? 0) + 1;
    }
    return tally;
}

/** The Web Bundle ID: the integrity block names it near the file's start. */
const id = readFileSync(bundle)
    .subarray(0, 4096)
    .toString("latin1")
    .match(/[a-z2-7]{56}/)?.[0];
if (!id) throw new Error(`no Web Bundle ID in ${bundle}`);

const chrome = await launch(resolve(bundle));
try {
    const session = await openApp(chrome, id);
    if (!session)
        throw new Error("the app never opened: was the bundle installed?");
    for (const domain of ["Runtime.enable", "Log.enable", "Page.enable"])
        await chrome.call(domain, {}, session);
    // a returning visitor: no setup page
    await evaluate(
        chrome,
        session,
        "localStorage.setItem('civil:setup-complete', 'e2e')",
    );
    await chrome.call(
        "Page.navigate",
        { url: `isolated-app://${id}/` },
        session,
    );
    const ready =
        "location.pathname === '/' && document.readyState === 'complete' && !!window.scramjetReady";
    for (
        let i = 0;
        i < 120 &&
        (await evaluate(chrome, session, ready).catch(() => false)) !== true;
        i++
    )
        await Bun.sleep(500);
    const checks = (await evaluate(chrome, session, CHECKS)) as Record<
        string,
        any
    >;
    const ok =
        !checks.scramjetError &&
        checks["epoxy@2"]?.status === 200 &&
        checks.libcurl?.status === 200 &&
        checks.frame?.sockets === "NotAllowedError" &&
        checks.suggestions > 0 &&
        checks.favicon?.status === 200 &&
        checks.session?.anonymous !== undefined &&
        checks.restricted === 403;
    console.log(
        JSON.stringify({
            ok,
            id: `isolated-app://${id}/`,
            checks,
            errors: messages(chrome.events),
            ...(all && { counts: counts(chrome.events) }),
        }),
    );
} finally {
    await chrome.stop();
}
