# Native Chrome startup boundaries, 13 November 2026

Chrome 157.0.8103.50 loaded four complete retained extensions in separate,
fresh Windows profiles. This supplies actual extension-worker startup evidence
with native Chrome APIs. Dyknow stopped its application services at its OS
gate. Gopher surfaced unmanaged-device failures. Both ClassLink workers
registered without a reported worker error during the observation window.
These results do not establish enrolled policy behavior or remote acceptance.

## Package identity and environment

`extensions/filter-audit-2026-11-13/native-startup/replay.cjs` authenticates each
CRX publisher proof against the expected ID, extracts the signed ZIP, and
records all 420 file hashes before loading. Every executable source remains
unchanged. The only fixture change is the manifest public key used by Chrome
to assign the unpacked extension ID.

Gopher and both ClassLink manifests omit that key. Dyknow's signed manifest
contains a key deriving the legacy ID `kmpjlilnemjciohjckjadmgmicoldglf`, although
its authenticated CRX publisher proof derives `ehldjdeaoebgafllfobddbfbfpmammmc`.
The first assertion rejected that difference. `manifest-key-control.json`
retains the failure. The loader now records the original key ID and substitutes
the authenticated publisher key in its fixture copy. It does not change the
retained package, merge the identities, or claim the altered manifest is signed.

| Extension | Version | Signed files | Observed native startup |
|---|---|---:|---|
| Dyknow Cloud | 7.11.38 | 310 | Worker registered; `filesystem` session checkpoint and `chromeos-checkin` alarm existed. It logged `Dyknow is not supported on this os`. |
| Gopher Buddy Premium | 1.0.0.15 | 55 | Worker registered and created `gopher-buddy-main-alarm`. Chrome reported two uncaught promise errors, both `Device Not Managed`. |
| ClassLink Analytics+ | 0.6.6 | 28 | Worker registered, created `periodAlarm`, and stored `ANA_SESSION_STATE_V1` in session storage. No worker error was reported during the window. |
| ClassLink OneClick | 12.7 | 27 | Worker registered. Local and session storage were empty at the snapshot. No worker error was reported during the window. |

The page is an intercepted, inert document at `https://probe.invalid/newTab`.
All four runs retained its `Civil new tab` text with no page exception. Each
run waits three seconds after loading that document. No enrollment policy,
logged-in account, application launch metadata, fake platform result, or
Chrome API replacement is supplied. Queries of worker state retain storage
key names, not stored values. No SSO task payload is executed.

The profiles report Windows and a native `OffscreenCanvas` constructor. They
do not expose `chrome.enterprise.deviceAttributes` or
`chrome.enterprise.networkingAttributes`. These missing platform capabilities
are observed boundaries, not APIs to invent in order to obtain a clean result.
Prisma is outside this pass because its native-messaging and proxy permissions
require a separately controlled companion/network environment. Its earlier
[offscreen replay](filter-audit-2026-11-11-prisma-offscreen.md) remains distinct.

## Source interpretation

Dyknow's signed `js/mjs/application.js` starts identification, QSR, activity,
and blocking services only when `detectOS()` returns `Chrome OS` or its debug
flag is true. Otherwise lines 58–65 log the observed message, select disabled
icons, and disable the action. Chrome's worker error event includes that logged
error; it is not evidence of an uncaught startup exception. This explains why
a running worker and a filesystem checkpoint do not prove classroom services
started. The [active-source audit](filter-audit-2026-11-10-dyknow-active-closure.md)
owns the related REA and source inventories.

Gopher's signed `extension-ServiceWorker.js` lines 965–985 create three device
attribute promises before awaiting their results. The serial-number and
asset-ID paths reject when `enterprise` is absent. Chrome reports uncaught
rejections at lines 971 and 977 in this environment. The console also prints
`Extension Init Complete`; that message therefore does not prove every async
initialization branch succeeded. The [worker audit](filter-audit-2026-11-11-gopher-worker.md)
owns the existing REA graph and synthetic managed-state replay.

ClassLink's clean startup observations cover this empty-profile state. They
do not cover monitoring enabled by tenant metadata. The separate
[OneClick coverage map](filter-audit-2026-11-13-oneclick-coverage.md) identifies
five remaining local validation groups, including launch correlation,
shutdown, window movement, worker restart, and page readiness. The native run
does not trigger its special first-window callback or a worker restart.

## Network and archive evidence

Before loading an extension, Chrome uses a loopback HTTP proxy that returns
403 for every ordinary request and HTTPS CONNECT. The proxy never opens an
upstream connection. A DNS guard rejects non-loopback names, QUIC is disabled,
and proxy bypass is disabled. An HTTPS request to an `.invalid` control host
must fail and produce the expected CONNECT record in each run. The supplied
page is fulfilled locally by the browser harness.

Analytics+ attempted its incompatibility-list URL and HTTPS then HTTP local
configuration URLs. Gopher attempted Google's homepage. Those attempts receive
no vendor responses. The proxy also sees browser-owned Google traffic; CONNECT
hostnames alone do not identify an extension API or its path.

`archive-lookups.json` retains five Wayback MCP searches of canonical paths.
The query-value-free incompatibility list and both local configuration URLs
returned no captures. Google's homepage and Chrome's browser-owned time-service
path returned captures. There were no failed searches. The historical homepage
and time responses do not characterize extension APIs and were not used for
integration. Fixture `.invalid` URLs were excluded. No new API client or
middleware target follows from this pass.

## Reproduction and verification

From the repository root, with the retained packages and installed Chrome:

```powershell
node extensions/filter-audit-2026-11-13/native-startup/replay.cjs
```

The final run asserts all four IDs and versions, the Windows/native-canvas
capabilities, expected worker errors, absence of page exceptions, retained
document text, and the deny-proxy controls. It exits successfully and closes
all four browser contexts and proxy servers. `replay.json` has SHA-256
`2413b35ab08be77b0532f4a1675d5f4853f004a5dbbffb7d48fbabcd8ce68f83`.
The recorded script SHA-256 is
`e41935219a77ddd2ac495842e6e8de2462eb0e6ff6abc2a4788f2be65bdde723`.

The first restricted browser attempt could not reach the loopback proxy;
the authorized local run passed its control. A later assertion run hit an
unhandled reset on a rejected CONNECT socket. The harness now records socket
errors, and the final rerun passed. A process check after the interrupted run
found no remaining Chrome process using this audit's profile paths.

Formatting and authored-function length checks passed; the longest function
is 57 lines. Product code was unchanged, so the product suite and builds were
not rerun. Unmanaged Windows startup does not close managed ChromeOS,
authenticated service, installed enforcement, or historical-package gaps.
