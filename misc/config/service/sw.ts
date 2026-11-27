import { lookup } from "mrmime";
import {
    navConditionMatches,
    navRedirectTarget,
} from "$config/shared/dnrNavMatch";
import { DNR_NAV_DIR, type DnrNavRule } from "$config/shared/dnrNavRules";
import { getExtensionFile } from "$config/shared/extensionFile";
import { PROXY_PREFIX } from "$config/shared/runtimeScripts";
import { decode, encode } from "$config/shared/xorCodec";

import {
    defaultPolicy,
    externalizeScripts,
    InlineScripts,
} from "../../wisp/browser/csp";
import { serveWisp } from "../../wisp/browser/sw";
import {
    apiResponse,
    bundledBlocked,
    isApiPath,
    serveApiHost,
} from "./isolatedApi";

/**
 * Civil as an Isolated Web App (`bun run build:iwa`). Its CSP refuses
 * inline scripts and wants Trusted Types, here too, and the pages it
 * proxies share the app's origin, so they would share its Direct Sockets.
 */
const ISOLATED = self.location.protocol === "isolated-app:";
const inlineScripts = new InlineScripts();
if (ISOLATED) {
    // importScripts takes a TrustedScriptURL under the app's CSP
    defaultPolicy();
    // pages that reach the Wisp engine through this worker (misc/wisp/browser/sw.ts)
    serveWisp(self as unknown as ServiceWorkerGlobalScope);
    // and the server's API, which the engine's window answers (./isolatedApi.ts)
    serveApiHost(self as unknown as ServiceWorkerGlobalScope);
}

importScripts("/scramjetController/controller.sw.js");

if (navigator.userAgent.includes("Firefox")) {
    Object.defineProperty(globalThis, "crossOriginIsolated", {
        value: true,
        writable: true,
    });
}

const CIVIL_EXT_RE = /^\/civil-ext\/([^/]+)\/(.+)$/;

/** Every extension's stored navigation-redirect rules (see dnrNavRules.ts). */
async function* readNavRedirectRules(): AsyncGenerator<{
    extId: string;
    rules: DnrNavRule[];
}> {
    const opfsRoot = await navigator.storage.getDirectory();
    let navDir: FileSystemDirectoryHandle;
    try {
        navDir = await opfsRoot.getDirectoryHandle(DNR_NAV_DIR);
    } catch {
        return; // directory doesn't exist yet
    }
    for await (const [fileName, handle] of (
        navDir as FileSystemDirectoryHandle & {
            entries(): AsyncIterable<[string, FileSystemHandle]>;
        }
    ).entries()) {
        if (!fileName.endsWith(".json") || handle.kind !== "file") continue;
        try {
            const file = await (handle as FileSystemFileHandle).getFile();
            const stored = JSON.parse(await file.text()) as
                | DnrNavRule[]
                | { extensionId?: string; rules?: DnrNavRule[] };
            yield Array.isArray(stored)
                ? { extId: fileName.slice(0, -5), rules: stored }
                : {
                      extId: stored.extensionId ?? fileName.split(".")[0]!,
                      rules: stored.rules ?? [],
                  };
        } catch {}
    }
}

/**
 * Check OPFS for static and runtime DNR navigation-redirect rules.
 * If a matching redirect rule is found for the given original URL, returns the
 * Civil-equivalent redirect URL (converting chrome-extension:// to /civil-ext/).
 * Called for main-frame navigate requests to intercept *.user.js installs.
 */
async function checkDNRNavRedirect(
    originalUrl: string,
): Promise<string | null> {
    let url: URL;
    try {
        url = new URL(originalUrl);
    } catch {
        return null;
    }
    try {
        for await (const { extId, rules } of readNavRedirectRules()) {
            // One malformed rule skips the rest of its file, not the others.
            try {
                for (const rule of rules) {
                    if (rule.action?.type !== "redirect") continue;
                    if (!navConditionMatches(rule.condition, url, originalUrl)) {
                        continue;
                    }
                    const target = navRedirectTarget(
                        rule,
                        extId,
                        originalUrl,
                        self.location.origin,
                    );
                    if (target) {
                        return target.replace(
                            /^chrome-extension:\/\/([^/]+)\//,
                            `${self.location.origin}/civil-ext/$1/`,
                        );
                    }
                }
            } catch {}
        }
    } catch {}
    return null;
}

function proxyRedirectUrl(requestUrl: string, targetUrl: string): string {
    const origin = self.location.origin;

    if (requestUrl.startsWith(origin + PROXY_PREFIX)) {
        const requestPath = new URL(requestUrl).pathname;
        const framePrefix = requestPath.slice(
            0,
            requestPath.lastIndexOf("/") + 1,
        );
        return `${origin}${framePrefix}${encode(targetUrl)}`;
    }
    return targetUrl;
}

/** Puts `injection` first inside <head>, else <html>, else the document. */
function injectAtTop(html: string, injection: string): string {
    if (/<head[^>]*>/i.test(html)) {
        return html.replace(
            /<head([^>]*)>/i,
            (_m, a: string) => `<head${a}>${injection}`,
        );
    }
    if (/<html[^>]*>/i.test(html)) {
        return html.replace(
            /<html([^>]*)>/i,
            (_m, a: string) => `<html${a}>${injection}`,
        );
    }
    return injection + html;
}

const FRAME_SPOOF = `<script>
(function(){
  try {
    Object.defineProperty(window,'top',{get:function(){return window;},configurable:true});
    Object.defineProperty(window,'parent',{get:function(){return window;},configurable:true});
    Object.defineProperty(window,'frameElement',{get:function(){return null;},configurable:true});
  } catch(e){}
})();
</script>`;

/** The extension's HTML page with the chrome.* shim and its options inlined. */
async function withExtensionShim(
    opfsRoot: FileSystemDirectoryHandle,
    html: string,
    extId: string,
): Promise<string> {
    try {
        const shimDir = await opfsRoot.getDirectoryHandle("_civil_shim");

        const shimJsHandle = await shimDir.getFileHandle("shim.js");
        const shimSrc = await (await shimJsHandle.getFile()).text();

        const optsHandle = await shimDir.getFileHandle(`${extId}_opts.json`);
        const optsJson = await (await optsHandle.getFile()).text();

        const safeOpts = optsJson.replace(/<\/script/gi, "<\\/script");
        const safeShim = shimSrc.replace(/<\/script/gi, "<\\/script");

        const injection = `${FRAME_SPOOF}<script>window.__CIVIL_SHIM_OPTIONS__=${safeOpts};</script><script>${safeShim}</script>`;
        return injectAtTop(html, injection);
    } catch {
        return html;
    }
}

async function serveCivilExt(request: Request): Promise<Response | null> {
    const url = new URL(request.url);
    const match = CIVIL_EXT_RE.exec(url.pathname);
    if (!match) return null;

    const [, extId, filePath] = match;

    try {
        const opfsRoot = await navigator.storage.getDirectory();
        const file = await getExtensionFile(extId, filePath);

        const contentType = lookup(filePath) ?? "application/octet-stream";

        if (contentType === "text/html") {
            const html = await withExtensionShim(
                opfsRoot,
                await file.text(),
                extId,
            );
            return new Response(html, {
                status: 200,
                headers: {
                    "Content-Type": "text/html; charset=utf-8",
                    "Access-Control-Allow-Origin": "*",
                },
            });
        }

        return new Response(file, {
            status: 200,
            headers: {
                "Content-Type": contentType,
                "Content-Length": String(file.size),
                "Access-Control-Allow-Origin": "*",
            },
        });
    } catch {
        return new Response("Extension file not found", { status: 404 });
    }
}

// Keep protocol notes outside injected text: Lightspeed's helper scans inline
// script contents, including comments, for engine signatures.
// Save native BroadcastChannel before Scramjet wraps its prototype.postMessage.
// Scramjet rewrites BroadcastChannel.prototype.postMessage to inject a
// $scramjet$messagetype wrapper around every message payload.  Our extension
// bus messages must be delivered unwrapped, so we capture the native
// constructor and the native postMessage/addEventListener here, before
// Scramjet's controller.inject.js runs.
const CIVIL_CHII_PREAMBLE = `<script>
(function(){
  try {
    if (!window.__civilNativeWebSocket) {
      window.__civilNativeWebSocket = window.WebSocket;
    }
    if (!window.__civilNativeFetch) {
      window.__civilNativeFetch = window.fetch && window.fetch.bind(window);
    }
    if (!window.__civilNativeXHR) {
      window.__civilNativeXHR = window.XMLHttpRequest;
    }
    if (!window.__civilNativeMessageChannel) {
      window.__civilNativeMessageChannel = window.MessageChannel;
    }
    if (!window.__civilNativeMessagePort) {
      window.__civilNativeMessagePort = window.MessagePort;
    }
    if (!window.__civilNativeBroadcastChannel && window.BroadcastChannel) {
      window.__civilNativeBroadcastChannel = window.BroadcastChannel;
      try {
        window.__civilNativeBCPostMessage = window.BroadcastChannel.prototype.postMessage;
        window.__civilNativeBCAddEventListener = window.BroadcastChannel.prototype.addEventListener;
      } catch(e2) {}
    }
    // Save native eval before Scramjet wraps it, so the content shim can
    // execute injected userscript code without going through Scramjet's
    // JS rewriter (which would rewrite location/window refs but silently
    // prevent script-tag-based injection from executing).
    if (!window.__civilNativeEval) {
      try { window.__civilNativeEval = eval; } catch(e3) {}
    }
    // Save the real window's event APIs before Scramjet proxies \`window\`. The
    // Chii DevTools bridge dispatches CustomEvents between the injected client
    // and the host on the real contentWindow; via Scramjet's window proxy those
    // events never reach the host's listener, so the injected client uses these
    // unproxied references instead.
    if (!window.__civilNativeDispatchEvent) {
      try {
        window.__civilNativeWindow = window;
        window.__civilNativeAddEventListener = window.addEventListener.bind(window);
        window.__civilNativeRemoveEventListener = window.removeEventListener.bind(window);
        window.__civilNativeDispatchEvent = window.dispatchEvent.bind(window);
        window.__civilNativeCustomEvent = window.CustomEvent;
      } catch(e4) {}
    }
  } catch(e) {}
})();
</script>`;

/**
 * Minimal chrome.runtime.sendMessage stub injected at document_start into every
 * proxied HTML page.  This lets sites like Greasyfork detect installed
 * userscript managers (Tampermonkey) synchronously during page parse, long
 * before injectExtensionShimsIntoIframe fires after the load event.
 *
 * Design constraints:
 *   - Uses only `var` (never const/let) so Scramjet's client-side script
 *     rewriter can re-evaluate this tag without hitting SyntaxErrors.
 *   - Re-entry guard (__civil_ext_stub) makes re-evaluation a no-op.
 *   - SW has no access to OPFS, so the stub can't know which extensions are
 *     installed.  Instead it intercepts ALL sendMessage(stringId, ...) calls
 *     and routes them to the civil-ext-bus-{extId} BroadcastChannel.  If no
 *     background is running for that ID the message is silently ignored.
 *   - The full shim (injected after load) replaces window.chrome entirely;
 *     __civil_chrome_injected stays unset so the full shim initialises normally.
 */
// Use native BroadcastChannel saved by CIVIL_CHII_PREAMBLE before Scramjet
// wraps BroadcastChannel.prototype.postMessage.  Scramjet's wrapper injects
// a {$scramjet$messagetype, $scramjet$data} envelope around every message,
// which breaks the extension bus protocol (runtime.ts checks data.kind).
const CIVIL_EXT_DETECT_STUB = `<script>
(function() {
  // Relay a log message to Civil's top-level window console (visible in main
  // DevTools without needing to switch frame context).
  function civilLog() {
    var msg = '[civil-ext-stub] ' + Array.prototype.join.call(arguments, ' ');
    try {
      if (window.top && window.top !== window) {
        window.top.dispatchEvent(new CustomEvent('__civilDebug', { detail: msg }));
      }
    } catch(e) {}
    console.log(msg);
  }
  if (window.__civil_ext_stub) return;
  window.__civil_ext_stub = true;
  civilLog('STUB INSTALLED on', location.href.slice(0, 80));
  try {
    if (!window.chrome) window.chrome = {};
    if (!window.chrome.runtime) window.chrome.runtime = {};
    // Mark so the stub doesn't self-overwrite if this block somehow runs twice.
    if (window.chrome.runtime.__civil_stub) return;
    window.chrome.runtime.__civil_stub = true;
    var _NativeBC = window.__civilNativeBroadcastChannel || (typeof BroadcastChannel !== 'undefined' ? BroadcastChannel : null);
    var _nativeBCPost = window.__civilNativeBCPostMessage || (_NativeBC && _NativeBC.prototype.postMessage);
    var _nativeBCListen = window.__civilNativeBCAddEventListener || (_NativeBC && _NativeBC.prototype.addEventListener);
    var _origSend = window.chrome.runtime.sendMessage;
    window.chrome.runtime.sendMessage = function(extIdOrMsg, msgOrOpts, optsOrCb, maybeCb) {
      // Only intercept external calls: sendMessage(extId:string, msg, ...)
      if (typeof extIdOrMsg !== 'string') {
        civilLog('sendMessage (internal) - passing through');
        if (typeof _origSend === 'function') return _origSend.apply(window.chrome.runtime, arguments);
        return;
      }
      civilLog('sendMessage (external) extId=' + extIdOrMsg + ' NativeBC=' + !!_NativeBC + ' nativeBCPost=' + !!_nativeBCPost);
      if (!_NativeBC || !_nativeBCPost) {
        civilLog('WARN: no native BC - falling back');
        if (typeof _origSend === 'function') return _origSend.apply(window.chrome.runtime, arguments);
        return;
      }
      var extId = extIdOrMsg;
      var message = msgOrOpts;
      var callback = typeof optsOrCb === 'function' ? optsOrCb
                   : typeof maybeCb  === 'function' ? maybeCb
                   : null;
      try {
        var reqId = Math.random().toString(36).slice(2);
        var bus = new _NativeBC('civil-ext-bus-' + extId);
        var done = false;
        var onMsg = function(e) {
          var d = e.data;
          // Unwrap Scramjet envelope if present on incoming messages
          if (d && d.$scramjet$data !== undefined) d = d.$scramjet$data;
          if (!d || d.kind !== 'sendResponse' || d.reqId !== reqId) return;
          done = true;
          _nativeBCListen
            ? bus.removeEventListener('message', onMsg)
            : bus.removeEventListener('message', onMsg);
          try { bus.close(); } catch(ex) {}
          if (callback) { try { callback(d.response); } catch(ex2) {} }
        };
        // Use native addEventListener to avoid Scramjet callback wrapping
        if (_nativeBCListen) {
          _nativeBCListen.call(bus, 'message', onMsg);
        } else {
          bus.addEventListener('message', onMsg);
        }
        // Use native postMessage to bypass Scramjet's $scramjet$ envelope
        civilLog('posting sendMessageExternal reqId=' + reqId + ' to civil-ext-bus-' + extId);
        _nativeBCPost.call(bus, {
          kind: 'sendMessageExternal',
          reqId: reqId,
          from: 'civil-stub-' + reqId,
          contextType: 'content',
          message: message,
          sender: { url: (typeof location !== 'undefined' ? location.href : '') }
        });
        // Close after 3 s to avoid leaking the channel if the background
        // never responds (e.g. the extension is not actually installed).
        setTimeout(function() {
          if (!done) { try { bus.close(); } catch(ex) {} }
        }, 3000);
      } catch(ex3) {
        // BroadcastChannel not available or postMessage failed - fall back.
        if (typeof _origSend === 'function') _origSend.apply(window.chrome.runtime, arguments);
      }
    };
    // Expose chrome.runtime.id so pages that check it know an extension context
    // is present.  Left empty string - the real value is set by the full shim.
    if (!window.chrome.runtime.id) window.chrome.runtime.id = '';
  } catch(e) {}
  // Inject window.external keys for userscript managers (Tampermonkey etc).
  // Greasyfork detects TM via window.external?.Tampermonkey (set by TM content
  // script at document_start in real Chrome).  Civil runs content scripts after
  // page load, which is too late.  We bridge this by reading a localStorage key
  // written by syncExternalKeys() in extensions.ts whenever an extension is
  // installed/toggled, then setting window.external synchronously here.
  try {
    var _extKeysRaw = localStorage.getItem('civil-ext-external-keys');
    civilLog('civil-ext-external-keys raw:', _extKeysRaw, '| civil-extensions exists:', !!localStorage.getItem('civil-extensions'));
    if (_extKeysRaw) {
      var _extKeys = JSON.parse(_extKeysRaw);
      if (!window.external) {
        try { Object.defineProperty(window, 'external', { value: {}, writable: true, configurable: true }); } catch(_de) { window.external = {}; }
      }
      for (var _ek in _extKeys) {
        try { window.external[_ek] = _extKeys[_ek]; } catch(_ee) {}
      }
      civilLog('window.external keys injected:', Object.keys(_extKeys).join(', '));
    }
  } catch(_ke) {}
})();
</script>`;

function isUserScriptNavigation(
    originalUrl: string | undefined,
    requestMode: RequestMode | undefined,
): boolean {
    return Boolean(
        requestMode === "navigate" &&
            originalUrl &&
            /\.user\.(js|ts)(\?[^#]*)?$/i.test(originalUrl.split("#")[0]),
    );
}

/** A page that shows a userscript's source, so the install flow can read it. */
function userScriptInstallPage(js: string): Response {
    const escaped = js
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    const html = `<!DOCTYPE html>
<html>
<head>
${CIVIL_CHII_PREAMBLE}
${CIVIL_EXT_DETECT_STUB}
<meta charset="utf-8">
<title>Installing userscript…</title>
</head>
<body>
<pre id="civil-userscript-source" style="white-space:pre-wrap;word-break:break-all;font-size:12px">${escaped}</pre>
</body>
</html>`;
    const headers = new Headers();
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set("Cache-Control", "no-store");
    return new Response(html, { status: 200, headers });
}

async function injectChiiPreamble(
    response: Response,
    originalUrl?: string,
    requestMode?: RequestMode,
): Promise<Response> {
    try {
        const ct = response.headers.get("content-type") || "";

        if (isUserScriptNavigation(originalUrl, requestMode)) {
            const js = await response.text();
            if (js.includes("// ==UserScript==")) {
                return userScriptInstallPage(js);
            }
            return response;
        }

        if (!ct.toLowerCase().includes("text/html")) return response;

        const text = await response.text();
        const modified = injectAtTop(
            text,
            CIVIL_CHII_PREAMBLE + CIVIL_EXT_DETECT_STUB,
        );

        const headers = new Headers(response.headers);
        headers.delete("content-length");
        return new Response(modified, {
            status: response.status,
            statusText: response.statusText,
            headers,
        });
    } catch {
        return response;
    }
}

/** The real-origin `/civil-ext/` request a proxied URL decodes to, or null. */
function unwrapCivilExt(originalUrl: string): Request | null {
    try {
        const target = new URL(originalUrl);
        if (
            target.origin === self.location.origin &&
            target.pathname.startsWith("/civil-ext/")
        ) {
            return new Request(target.href);
        }
    } catch {}
    return null;
}

function decodeProxiedUrl(encodedUrl: string): string | null {
    try {
        const origin = self.location.origin;

        if (encodedUrl.startsWith(origin + PROXY_PREFIX)) {
            const afterPrefix = encodedUrl
                .slice((origin + PROXY_PREFIX).length)
                .split("?")[0];
            const segments = afterPrefix.split("/").filter(Boolean);
            const lastSegment = segments[segments.length - 1];
            if (!lastSegment) return null;
            return decode(lastSegment);
        }
    } catch {}
    return null;
}

const bannedCache = new Map<string, { banned: boolean; expiresAt: number }>();

async function checkBanned(originalUrl: string): Promise<boolean> {
    let hostname: string;
    try {
        hostname = new URL(originalUrl).hostname
            .toLowerCase()
            .replace(/^www\./, "");
    } catch {
        return false;
    }

    const cached = bannedCache.get(hostname);
    if (cached && Date.now() < cached.expiresAt) return cached.banned;

    // the app has no server to ask: its build bundled the list
    if (ISOLATED)
        return bundledBlocked().then(
            list => list.has(hostname),
            () => false,
        );

    try {
        const res = await fetch(
            `/api/checkBanned?url=${encodeURIComponent(originalUrl)}`,
        );
        if (!res.ok) return false;
        const data = await res.json();
        // Only a verdict from the expected response may affect later requests.
        if (typeof data?.banned !== "boolean") return false;
        bannedCache.set(hostname, {
            banned: data.banned,
            expiresAt: Date.now() + 5 * 60 * 1000,
        });
        return data.banned;
    } catch {
        return false;
    }
}

/**
 * Build the block response for a restricted domain: /ban redirect for a
 * top-level document navigation, 403 otherwise. Either way the site is only
 * refused: nothing counts against the student, however often they ask.
 *
 * Gate on request.destination === "document", not request.mode === "navigate".
 * A subframe navigation also has mode "navigate". So a page that embeds a
 * restricted tracker host would redirect that iframe to /ban and boot the
 * whole app inside the tracker frame. Only a top-level navigation has
 * destination "document". An embedded frame has destination "iframe".
 */
function bannedBlockResponse(target: string, request: Request): Response {
    if (request.destination === "document") {
        let hostname = target;
        try {
            hostname = new URL(target).hostname;
        } catch {}
        return Response.redirect(
            `${self.location.origin}/ban?reason=${encodeURIComponent(`${hostname} is restricted by this proxy`)}`,
            302,
        );
    }
    return new Response(null, { status: 403 });
}

/**
 * Inspect a proxied response for a redirect (3xx) whose target is a restricted
 * domain and block it. Closes the search-result / interstitial bypass: a request
 * to an allowed URL (e.g. google.com/url?q=<banned>) whose response redirects to
 * a banned domain would otherwise never be seen by the request-side checkBanned.
 * Handles both proxy-rewritten Location values (<prefix><enc>) and absolute
 * real URLs.
 */
async function guardBannedRedirect(
    response: Response,
    request: Request,
): Promise<Response | null> {
    if (response.status < 300 || response.status >= 400) return null;
    const loc = response.headers.get("location");
    if (!loc) return null;

    let abs = loc;
    try {
        abs = new URL(loc, request.url).href;
    } catch {}

    let target = decodeProxiedUrl(abs);
    if (!target && /^https?:\/\//i.test(abs)) target = abs;
    if (!target) return null;

    if (!(await checkBanned(target))) return null;
    return bannedBlockResponse(target, request);
}

const POPUP_PREFIXES = ["/action-popup/", "/options-tab/", "/ask-tab/"];

/** An extension's popup, options or ask page, from the cache the browser
 *  chrome fills in OPFS. */
async function servePopupPage(cacheKey: string): Promise<Response> {
    try {
        const opfsRoot = await navigator.storage.getDirectory();
        const cacheDir =
            await opfsRoot.getDirectoryHandle("_civil_popup_cache");
        const fileHandle = await cacheDir.getFileHandle(`${cacheKey}.html`);
        const file = await fileHandle.getFile();
        const html = await file.text();
        return new Response(html, {
            status: 200,
            headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
            },
        });
    } catch {
        return new Response("Popup not ready", { status: 503 });
    }
}

/** The answer to a request for one of Civil's own extension or devtools
 *  paths, or null when the request is not one of them. */
async function civilPathResponse(
    request: Request,
    url: URL,
): Promise<Response | null> {
    const moved = ISOLATED && inlineScripts.response(url.pathname);
    if (moved) return moved;

    if (url.protocol === "chrome-extension:") {
        try {
            return await fetch(request);
        } catch {
            return new Response(null, {
                status: 200,
                headers: { "x-civil-probe-miss": "1" },
            });
        }
    }

    if (url.pathname.startsWith("/civil-ext/")) {
        const extResponse = await serveCivilExt(request);
        if (extResponse) return extResponse;
    }

    if (url.pathname === "/chii" || url.pathname.startsWith("/chii/")) {
        return fetch(request);
    }

    if (url.pathname === "/civil-ext-bg-frame") {
        return new Response(
            "<!DOCTYPE html><html><head></head><body></body></html>",
            {
                status: 200,
                headers: {
                    "Content-Type": "text/html",
                    "Cache-Control": "no-store",
                },
            },
        );
    }

    const popupPrefix = POPUP_PREFIXES.find(prefix =>
        url.pathname.startsWith(prefix),
    );
    if (popupPrefix) {
        return servePopupPage(url.pathname.slice(popupPrefix.length));
    }

    return null;
}

/** A request under the scramjet prefix: a proxied page or one of its
 *  subresources. */
async function proxiedResponse(
    event: FetchEvent,
    request: Request,
): Promise<Response> {
    const originalUrl = decodeProxiedUrl(request.url);

    // An extension content script running inside a proxied page asks for its
    // own files by `chrome.runtime.getURL`, which the shim resolves to the real
    // origin (`/civil-ext/<id>/...`). Scramjet rewrites that fetch like any
    // other, so it arrives here prefixed, and its request handler refuses to
    // proxy the real origin: "attempted to fetch from same origin". Unwrap it
    // and serve the file from OPFS as the unprefixed path would have. Only this
    // path: a proxied page must not reach Civil's own API with the user's
    // cookies.
    if (originalUrl) {
        const extRequest = unwrapCivilExt(originalUrl);
        if (extRequest) {
            const extResponse = await serveCivilExt(extRequest);
            if (extResponse) return extResponse;
        }
    }

    if (
        originalUrl &&
        isUserScriptNavigation(originalUrl, request.mode) &&
        !originalUrl.includes("#bypass=true")
    ) {
        const dnrRedirect = await checkDNRNavRedirect(originalUrl);
        if (dnrRedirect) {
            return Response.redirect(
                proxyRedirectUrl(request.url, dnrRedirect),
                302,
            );
        }
    }

    if (originalUrl && (await checkBanned(originalUrl))) {
        return bannedBlockResponse(originalUrl, request);
    }

    if (($scramjetController as any).shouldRoute(event)) {
        const response = (await ($scramjetController as any).route(
            event,
        )) as Response;
        const blocked = await guardBannedRedirect(response, request);
        if (blocked) return blocked;
        return injectChiiPreamble(
            response,
            originalUrl ?? undefined,
            request.mode,
        );
    }

    return await fetch(request);
}

async function swResponse(event: FetchEvent) {
    const { request } = event;
    const url = new URL(request.url);

    const civilResponse = await civilPathResponse(request, url);
    if (civilResponse) return civilResponse;

    if (ISOLATED && url.origin === self.location.origin && isApiPath(url.pathname))
        return apiResponse(self as unknown as ServiceWorkerGlobalScope, event);

    if (!url.pathname.startsWith(PROXY_PREFIX)) {
        return fetch(request);
    }

    return proxiedResponse(event, request);
}

/** A proxied page may not use the app's sockets, nor may its frames and workers. */
const NO_SOCKETS = "direct-sockets=(), local-network=(), loopback-network=()";

/**
 * A response for the app's CSP: a page's inline scripts move to files this
 * worker serves; a proxied page also loses the app's Direct Sockets.
 */
async function forIsolatedApp(
    response: Response,
    request: Request,
): Promise<Response> {
    const html = /text\/html/i.test(response.headers.get("content-type") ?? "");
    const proxied = new URL(request.url).pathname.startsWith(PROXY_PREFIX);
    // a redirect or an opaque answer passes as it is
    const plain = response.status < 200 || response.type === "opaqueredirect";
    // the bundle's own pages were fixed when it was packed (response.url set);
    // what this worker made, proxied or its own (response.url ""), is fixed here
    const made = html && response.url === "";
    if (plain || (!made && !(proxied && request.mode === "navigate")))
        return response;
    const headers = new Headers(response.headers);
    if (proxied) headers.set("Permissions-Policy", NO_SOCKETS);
    const init = { status: response.status, statusText: response.statusText, headers };
    if (!made) return new Response(response.body, init);
    headers.delete("content-length");
    const text = await externalizeScripts(await response.text(), code =>
        inlineScripts.put(code),
    );
    return new Response(text, init);
}

self.addEventListener("install", (event: ExtendableEvent) => {
    event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event: ExtendableEvent) => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event: FetchEvent) => {
    event.respondWith(
        swResponse(event)
            .then(r => (ISOLATED ? forIsolatedApp(r, event.request) : r))
            .catch(() => {
            const raw = event.request.url;
            const decoded = decodeProxiedUrl(raw);
            if (
                raw.startsWith("chrome-extension:") ||
                decoded?.startsWith("chrome-extension:")
            ) {
                return new Response(null, {
                    status: 200,
                    headers: { "x-civil-probe-miss": "1" },
                });
            }
            return new Response(null, {
                status: 502,
                statusText: "Proxy fetch failed",
            });
        }),
    );
});
