# The browser Wisp engine

The native engine's Wisp server (`../native`, after finalwisp) as WebAssembly,
running in the browser on Direct Sockets, plus a TypeScript SDK and a Vite
plugin that packs a proxy (Civil) into an installable Isolated Web App (IWA)
with the engine inside. No server is needed: the app's pages reach the
internet through the engine, the engine through the operating system's
sockets.

Everything the native engine does is here: Wisp versions 1 and 2, TCP and UDP
streams, password and key authentication, the MOTD, wsproxy (`/host:port`),
credit flow control with the bulk and fast lanes, the destination policy and
filters, every limit and rate, `dest_failfast`, the upstream proxy (SOCKS5,
HTTP CONNECT), the own resolver (`dns_server`), logs, the counters (Prometheus
text, `metrics_interval`, `metrics_listen`), serving Wisp on a TCP port
(`listen`) and the drain on shutdown. The options are the native engine's
names (`../native/src/config.rs`), plus `auth`. Not here: `graceful_close`
(Direct Sockets closes with a FIN only), `threads`, `dns_threads` and
`notsent_lowat` (accepted, so one options object fits both engines).

## How it fits together

- `src/`: the engine, Rust, without I/O of its own. The policy, the
  extensions, the packet and WebSocket framing and the rate parsing are the
  native engine's own files (`#[path]`). The host feeds in what clients and
  targets send; each call leaves commands in an outbox (`src/out.rs`).
- `engine.ts`: the host. Loads the module, runs the outbox, owns the sockets
  (`targets.ts`: TCP with Happy Eyeballs and BYOB reads, UDP, the DNS
  socket) and the clients (`clients.ts`: MessagePorts and accepted TCP
  connections, each with a window of bytes in flight). A port client's
  upload payloads and every download stay in JavaScript: the engine makes
  only their headers.
- `worker.ts`: the engine's dedicated worker. Chrome 158 has Direct Sockets
  in windows and dedicated workers only, not in service or shared workers.
- `host.ts`: `hostEngine()`, from a window of the app: starts the worker,
  restarts it if the module traps, and hands the service worker a port.
- `sw.ts`: `serveWisp()`, the service worker's front door: pages it controls
  reach the engine through it (`viaServiceWorker`). Where a service worker
  has Direct Sockets, the engine runs there instead.
- `client.ts`: the page side. `wispStreams()` is epoxy's custom transport
  (its `wisp` option, as a function), `wispSocket()` libcurl's (`transport`),
  one wsproxy connection per TCP connection.
- `csp.ts`: pages under the IWA's fixed CSP (no inline script, no eval,
  Trusted Types required). Inline and `data:` scripts get files of their own,
  the element staying where it was so a page that hydrates finds its DOM.
- `vite.ts`: `isolatedWebApp()`, the Vite plugin, and `packIwa()`: one Signed
  Web Bundle with the site, the engine and the manifest.

## Build and run

```sh
rustup target add wasm32-unknown-unknown
bun run build:wisp-browser     # wisp.wasm beside this file (gitignored)
bun run build:iwa              # Civil as dist/civil.swbn
```

`build:iwa` signs with `IWA_SIGNING_KEY` (an Ed25519 private key, PEM) and
otherwise with a development key it makes in `.iwa-dev-key.pem`
(gitignored). The key is the app's identity: its Web Bundle ID, the
`isolated-app://` origin, comes from it, and an update must be signed with
the same key. Keep the release key out of the repository.

Install the bundle in developer mode: `chrome://flags/#enable-isolated-web-app-dev-mode`,
then `chrome://web-app-internals`, "Install IWA from Signed Web Bundle". Or
start Chrome with `--enable-features=IsolatedWebApps,IsolatedWebAppDevMode
--install-isolated-web-app-from-file=dist/civil.swbn`. Outside developer
mode, Chrome installs IWAs by enterprise policy only.

## Using the SDK elsewhere

```ts
// a window of the IWA
import { hostEngine } from "misc/wisp/browser/host";
import { wispSocket, wispStreams } from "misc/wisp/browser/client";

const wisp = hostEngine({ worker: "/_wisp/worker.js", wasm: "/_wisp/wisp.wasm", options: { preset: "public" } });
new EpoxyTransport({ wisp: () => wispStreams(wisp.connect, { protocol: "wisp-v2" }), wisp_v2: true });
new LibcurlTransport({ wisp: "ws://wisp.invalid/", transport: wispSocket(wisp.connect) });
await wisp.listen({ host: "0.0.0.0" }); // a Wisp server for other machines too
```

The plugin adds `/_wisp/wisp.wasm` and `/_wisp/worker.js` to the bundle. The
manifest gets `direct-sockets` and `cross-origin-isolated`; an app whose
engine may reach private or loopback addresses (`allow_private`,
`allow_loopback`) adds `local-network` and `loopback-network`, and the user
is asked once.

## In Civil

IWA mode is `location.protocol === "isolated-app:"`. `scramjetInit.ts` hosts
the engine with the server's options (`preset: "public"`, the restricted
domains, which the build fetches into `/_iwa/blocked.json`) and gives epoxy
and libcurl their engine transports; Bare needs the server and is skipped.
The service worker moves inline scripts out of the pages it serves and gives
every proxied page `Permissions-Policy: direct-sockets=(), local-network=(),
loopback-network=()`: proxied pages share the app's origin, and must not
share its sockets.

The server's API (`/api/*`, `/filterCheck/*`, and the suggestions its
`/suggestions` WebSocket gave) is answered by the window that hosts the
engine (`misc/config/scramjet/isolatedApi.ts`): the service worker hands it
each request (`misc/config/service/isolatedApi.ts`), and it answers through
the engine, on libcurl whichever transport the proxy uses (see below).
Suggestions, favicons and extension downloads it fetches itself,
as run.ts would; the routes that need Civil's database (the session, bans,
visits, districts, the iboss and GoGuardian lists, the filter checks) go to
Civil's server (`PRODUCTION_HOST`), with the server's cookies kept in a jar
of the app's (`localStorage` `civil:api-cookies`), since those requests
leave by the engine and the browser keeps none. Restricted sites get the ban
page again: the service worker checks the bundled list. The search boxes
post their suggestion messages to the service worker, which sees no
WebSocket (`suggestionSocket`, `src/lib/browserHelpers.ts`). Proxied pages
get a 403 for any of it.

What does not work in the IWA, because its CSP forbids it or there is no
server: proxied code that uses `eval` or `new Function`, inline event
handler attributes and scripts a page inserts as text; workers whose
bootstrap comes as a `data:` URL; the ads (remote scripts); ClassLink
sign-in, whose callback ends on the server's origin, not the app's
(`/api/authProviders` says so); the server's routes when Civil's server is
unreachable, and before a window hosts the engine (the first-run `/setup`
page). The default Trusted Types policy passes strings through, as a proxy
must; the CSP still keeps every script to the app's own URLs.

epoxy 2.1.20 stalls on the engine's streams (`wispStreams`) when several
connections start at once on one client: four first requests on a new
client, or four to new hosts on a warm one, and epoxy stops reading its Wisp
connection after the first server packet, so every later request on that
client hangs too (seen in `iwa-e2e`, Wisp versions 1 and 2 alike; the
engine had sent the data). libcurl, a connection per request, does not.
Same-host requests on a warm client pass.

## Tests and benchmarks

```sh
cargo test                                  # here: the engine, natively
bunx vitest run misc/wisp/browser           # the engine's module on Node's sockets (nodeSockets.ts)
caveman-blocks run iwa-e2e                  # dist/civil.swbn in Chrome: engine, transports, a proxied page
bun misc/wisp/browser/bench/run.ts 5        # against the native engine (bun run build:wisp-native)
```

`bench/run.ts` drives both engines with one load generator (`bench/load.ts`,
Bun's WebSocket client) on loopback: the native engine's `listen()`, and the
browser engine's in headless Chrome 158, from a small bench IWA. 2026-11-25,
Windows 11, Ryzen 7 4800HS, 5 s runs, two runs each:

| case | native | browser | browser / native |
|---|---|---|---|
| download, 1 stream (MiB/s) | 242–248 | 165–173 | 0.67–0.71 |
| download, 10 x 10 (MiB/s) | 542–578 | 260–267 | 0.46–0.48 |
| request/response, 1 stream (req/s) | 4,778–5,466 | 1,355–1,687 | 0.28–0.31 |
| request/response, 10 x 10 (req/s) | 15,522–15,714 | 7,964–8,299 | 0.51–0.53 |

The load generator limits both here (the native engine does about ten times
this under finalwisp's, `../bench/README.md`). What the browser engine pays:
Chrome's network stack runs in another process, so every read and write is an
IPC round trip, and the engine has one worker thread where the native one has
a thread per core. Raising the target sockets' buffers to 1 MiB took one
stream's download from 14 to 165 MiB/s; larger reads changed nothing.
