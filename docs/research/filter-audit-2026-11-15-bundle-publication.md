# Atomic bundle publication and Prisma stable refresh, 15 November 2026

The downloader now extracts into a temporary sibling of the requested bundle
and publishes it with a same-filesystem rename. A failed write leaves no
partial bundle in the cache. Empty package files are copied. Existing
nonempty directories without a manifest are preserved, and the downloader
reports the item as failed. A completed bundle published by another
downloader can satisfy the same cache request.

## Fresh cache

Civil's normal downloader fetched **five packages** into an empty cache.
All **917 files** matched the corresponding entries in independently
verified CRXs. The cache held exactly the five bundle directories. A warm
run reported five cached and zero failures.

| Extension | Version | Matched files |
| --- | --- | ---: |
| Prisma Browser Extension | 1.9065.0 | 497 |
| Dyknow Cloud | 7.11.38 | 310 |
| Gopher Buddy for Chrome Premium | 1.0.0.15 | 55 |
| ClassLink Analytics+ | 0.6.6 | 28 |
| ClassLink OneClick | 12.7 | 27 |

The first comparison used the previous Prisma receipt and stopped at the
file count. A fresh stable XML response and its declared CRX independently
confirmed **1.9065.0** for `dbpnkcjkchadgbgihmmolkjcgjkodoaf`. The CRX is
**8,323,826 bytes**, with SHA-256
`af5d9f29cd6af5fb9a3a0afa5369145983bbccf58353465dea10da4139d5ef77`.
Its delivery header gives a Last-Modified date of 14 November 2026 at
20:35:42 UTC. The exact artifact URL returned no Wayback captures.
[Stable feed](https://hawkeye-extensions.talon-sec.com/crx/iopqrweunlsadkfcmvkfdhsja?prodchannel=stable)
· [1.9065.0 artifact](https://hawkeye-extensions.talon-sec.com/artifacts/dbpnkcjkchadgbgihmmolkjcgjkodoaf-1.9065.0.crx)

The superseded 1.8984.0 artifact still returns HTTP 200 and matches the
retained CRX byte for byte. The new signed ZIP removes one file, adds none
and changes 461 of 497 shared files. Its manifest still declares
`startup.html` as a web-accessible resource for all URLs. The earlier
runtime observations apply to 1.8984.0. The separate checks below cover
resource access and unconfigured startup on both versions.
[1.8984.0 artifact](https://hawkeye-extensions.talon-sec.com/artifacts/dbpnkcjkchadgbgihmmolkjcgjkodoaf-1.8984.0.crx)

## Prisma resource detection

Civil's resource probe uses `block.html`. Both signed ZIPs declare it for
`<all_urls>` and contain the same 333-byte file. Selected manifest fields
match across the releases, including permissions, content scripts,
background entry, web-accessible resources and update URL.

Two clean Chrome 157.0.8103.52 profiles ran the production `getFilters()`
against local fixtures. Each started with an empty result. Loading its
Prisma fixture returned exactly `["prismaBrowser"]`. The declared resource
returned status 200 with the signed ZIP digest. Chrome denied access to an
undeclared control file. Each fixture used the authenticated developer key,
manifest declarations and resource bytes. The fixture had no worker.

`war-1.8984.0-2026-11-15/browser-replay.json`,
`war-1.9065.0-2026-11-15/browser-replay.json` and
`manifest-1.9065.0-comparison.json` are under the Prisma evidence directory.
Reproduce from the repository root with
`node extensions/filter-audit-2026-11-10/war-browser/replay.cjs <output-directory> <signed-prisma-crx>`.

## Unconfigured Prisma worker startup

The audit verified all 498 old and 497 new extracted files against their
signed CRXs. The background worker's SHA-256 changed. Each version loaded
through Civil's extension host in a separate Bun 1.4.4 process, with empty
managed storage and external network access disabled. Over 250 ms, each
started without a recorded runtime error, made two requests handled by the
offline network stub and wrote one local storage key.

The host reported that VM-level detached rejection containment was
unavailable. The process-level collector caught its synthetic control
and recorded zero worker rejections through one turn after disposal.
The run covers unconfigured startup within the extension host.

The same two workers also ran in separate Node 26.13.0 processes for
250 ms with VM-level rejection tracking enabled. Each process collector
recorded its positive control. Each worker again produced two offline stub
requests, one local storage key, zero reported runtime errors and zero detached
rejections through the turn after disposal. All 21 focused Node tests passed,
including detached and caught rejection controls and observer disposal.

`startup-1.9065.0-comparison.json` and `startup-compare-command.txt` are
in the Prisma evidence directory. Run the retained PowerShell command
from the repository root to reproduce both isolated observations.
The Node equivalent is `startup-node-compare-command.txt`, with observations
in `startup-1.9065.0-node-comparison.json` and the focused test output in
`startup-node-containment-tests.log`.

### Native Chromium startup

Both releases registered their background worker in Debian Chromium
156.0.8078.79. Each ran in a separate disposable Linux container with a fresh
profile, only a loopback network interface, and a loopback proxy that denied
all requests. An HTTPS control request reached the proxy and failed. The
standard system and user native messaging directories were empty. No account
or enterprise policy was present.

The input directories matched all 498 and 497 files in the corresponding
verified CRXs. Chromium rejected the older package's reserved `_metadata`
directory when loading it unpacked. Its temporary copy therefore omitted
`_metadata/verified_contents.json`. The new package lacks that entry. Both
copies retained the signed manifests and executable files.

After three seconds, both workers had four local storage keys, no session
keys and one `ams-version` alarm. The inert `Civil new tab` document stayed
visible and reported no page error. For each release Chromium rejected a
blocking `webRequest` listener because the extension was unpacked without
enterprise installation policy. This explains a coverage gap in the Node
and Bun replays. The native run leaves managed blocking and companion
interactions unverified. The separate restart check below covers the
unconfigured worker. [Chrome webRequest reference](https://developer.chrome.com/docs/extensions/reference/api/webRequest)
· [December 2023 capture](https://web.archive.org/web/20231207202058id_/https://developer.chrome.com/docs/extensions/reference/api/webRequest)

Each worker attempted three feature flag requests, two bulk event posts and
one diagnostic post to the same LaunchDarkly proxy host. The loopback proxy
denied them before they could reach the vendor. Wayback returned empty results
for the host root and all three path prefixes. The receipts retain path
templates with the SDK ID and context redacted. This startup experiment
supplies no service response or tenant verdict.

The `native-linux-2026-11-15/` subdirectory contains `signed-source.jsonl`,
`native-summary.json`, sanitized per-release logs and the Wayback receipts.
Build the audit image with the retained `Containerfile` and run
`container-run-command.txt` from the Civil root to reproduce. The container
command mounts only the replay, the Playwright client and one verified
extension tree, all read-only.

### Worker restart, 20 November 2026

Both retained releases completed an explicit worker stop and restart in the
same isolated Chromium environment. Native lifecycle events recorded
`stopping`, `stopped`, `starting` and `running` under the same registration.
Each worker had already begun starting when the replay issued its explicit
start request. The new worker's `performance.timeOrigin` was later than
the original worker's value.

The first replay waited for a stable stopped state and failed because the
state had already advanced. The next checks exposed Playwright's retained
worker handle and destroyed execution context. The final replay records
the transient lifecycle events and attaches directly to the replacement
target for its snapshot. Chrome's published testing guidance describes
how debugger connections affect worker suspension. Its February 2024
capture retains the discussion of explicit stopping.
[Chrome worker testing guidance](https://developer.chrome.com/blog/eyeos-journey-to-testing-mv3-service%20worker-suspension)
· [February 2024 capture](https://web.archive.org/web/20240229064246id_/https://developer.chrome.com/blog/eyeos-journey-to-testing-mv3-service%20worker-suspension)

Each restart retained all four local keys and the exact values of three
keys. Only `last-heartbeat` changed. Session storage remained empty and
the `ams-version` alarm remained registered. Each run recorded two instances
of the known blocking-listener permission error and zero page errors.
The check covers explicit interruption while the
debugger is attached. Idle suspension, configured policy and companion
reconnection remain unverified.

The evidence directory contains
`native-restart-summary-2026-11-20.json`,
`native-<version>-restart-preservation-2026-11-20.log`,
`container-restart-command-2026-11-20.txt` and the archive receipts.
The retained command runs both releases from the Civil root. Snapshot
comparisons keep local values in memory and retain key names and counts.

REA separately inventoried the newer package and selected `background.js`
for inert source analysis. Attempts with 90-second and 240-second per-source
limits both timed out. Each result reports zero parsed files and one skipped
file. The exported `rea-worker-analysis-2026-11-20.json` retains both partial
Evidence records. This source analysis adds no worker semantic coverage.
The native restart observations above remain bounded to their replay.

## Prisma stable refresh, 20 November 2026

The stable XML feed now advertises **1.9115.0** for the same Prisma ID.
The signed package is **7,887,000 bytes** with SHA-256
`57cb14fae644df7940539393cccadce723061c5f22be1d96b6e75a3547b03df1`.
The delivery header records 18 November 2026 at 10:43:26 UTC as
Last-Modified. Wayback returned an empty result for the exact artifact URL.
[Stable feed](https://hawkeye-extensions.talon-sec.com/crx/iopqrweunlsadkfcmvkfdhsja?prodchannel=stable)
· [1.9115.0 artifact](https://hawkeye-extensions.talon-sec.com/artifacts/dbpnkcjkchadgbgihmmolkjcgjkodoaf-1.9115.0.crx)

Civil's verifier authenticated the developer proof, and the manifest key
derived the same ID. The downloader checked the signed version against
the feed and extracted all **495** files. Every extracted file matched
the signed ZIP. Compared with 1.9065.0, the new package removes two license
files and changes 462 shared files. Only the manifest's version field
changed. The declared `block.html` resource still matches the previous
333-byte file exactly.

Chrome 157.0.8103.80 detected `prismaBrowser` from the inert signed
resource fixture and denied the undeclared control file. In the separate
network-disabled Chromium restart check, the vendor worker retained four
local keys and the `ams-version` alarm. A new execution context rewrote
only `last-heartbeat`. Chromium reported the known blocking-listener
permission error during initialization, and the attempted URL paths
matched the previous release.

REA parsed all 293,421 bytes of the selected `offscreen.js` and counted
52,442 AST nodes with no parse failure. The graph is partial because it
excludes dependencies and exceeds the configured per-file limits for
dynamic call and property relations. The exported
`rea-offscreen-1.9115.0-2026-11-20.json` includes parent Evidence
`ev_957f49ab084fd74ed39a961c213d17fe057ce4f3058e2cac440fa4b39e71a3aa`.

Both prior offscreen fixtures passed in Chrome 157.0.8103.80 with the
1.9115.0 signed files and mocked extension messaging. The service and
lifecycle runs each announced readiness and recorded zero page errors.
They made five and two packaged-file requests respectively. The password
scoring test loaded the same three chunk filenames as 1.8984.0. The
replays cover the earlier fixture cases for codecs, image conversion,
password scoring, geolocation, iframe lifecycle, ICE and Atlas detection.
The native check below covers the image conversion transport. Managed
behavior and native transport for the other fixture cases remain open.
[Earlier fixture coverage](filter-audit-2026-11-11-prisma-offscreen.md#browser-observations)

Run the two retained commands from the Civil root.

```powershell
node extensions/filter-audit-2026-11-20/prisma-offscreen/offscreen.cjs
node extensions/filter-audit-2026-11-20/prisma-offscreen/offscreen-lifecycle.cjs
```

The Prisma evidence directory retains the feed, headers, signed CRX,
Wayback result and `manifest-1.9115.0-comparison.json`. The resource and
restart receipts are in `war-1.9115.0-2026-11-20/` and
`native-linux-2026-11-15/`. The restart directory also retains
`container-1.9115.0-restart-2026-11-20.txt`.

### Native offscreen messaging

Prisma 1.8984.0, 1.9065.0 and 1.9115.0 each opened its signed
`offscreen.html` during startup in network-disabled Debian Chromium
156.0.8078.79. A probe from the worker used Chromium's extension
messaging APIs and verified the connecting port's document URL. Each
live document returned a one-pixel PNG over the native port. Invalid PNG
input returned `{ "data": null, "error": {} }` in all three runs. The
mocked port fixture preserved the original error message. Chrome
documents JSON serialization for extension messaging, which is
consistent with the empty error object observed here.
[Chrome messaging reference](https://developer.chrome.com/docs/extensions/develop/concepts/messaging)

A separate 1.9115.0 run closed the existing document, confirmed zero
contexts and recreated it with Chromium's `BLOBS` reason. The document
announced `offscreenReady`, reopened the port and returned both image
results again. Closing the recreated document returned the count to zero.
The fixture initially tried `TESTING`, which Chromium rejected without
its testing switch. The archived API reference describes ordinary
document creation, closure and the runtime messaging boundary.
[Offscreen API capture](https://web.archive.org/web/20231215172304id_/https://developer.chrome.com/docs/extensions/reference/api/offscreen)

The two REA feature traces found no exact seed in the partial graph.
The signed source contains both literals, and the native run observed
the corresponding messages. `offscreen-reference-receipts-2026-11-20.json`
records the trace and Wayback results. The native receipts and their
PowerShell replay commands are in `native-linux-2026-11-15/`.

## Signed package binary inventory, 20 November 2026

`verifiedCrxZip` authenticated seven retained CRXs against their expected
developer IDs before the scan read the signed ZIP entries.

| Extension | Versions | Files |
| --- | --- | ---: |
| Prisma Browser Extension | 1.8984.0, 1.9065.0, 1.9115.0 | 498, 497, 495 |
| Dyknow Cloud | 7.11.38 | 310 |
| Gopher Buddy Premium | 1.0.0.15 | 55 |
| ClassLink Analytics+ | 0.6.6 | 28 |
| ClassLink OneClick | 12.7 | 27 |

Across 1,910 files, the scan found no PE, ELF or Mach-O header at the start
of a file, no conventional native executable or Wasm suffix, and no raw
Wasm core or component header anywhere in the entry bytes. It also checked
for ZIP, 7z, RAR, XZ, gzip and Zstandard signatures at the start of each
entry and found none. Runtime-produced or differently encoded bytes remain
outside this scan.

Text searches in scripts, HTML, JSON and source maps found Wasm MIME
markers only in Prisma. The numeric Wasm magic appears in file-type
detection branches that return extension and MIME metadata. Four scripts
contain those branches in each older package. The latest package has one
branch in `background.js`.

All three Prisma manifests declare `nativeMessaging`. Chrome requires a
separately registered host and starts it in a separate process. Palo Alto
lists its Native Messaging Hosts hardening control for the desktop
browser only. Managed Prisma extension deployment requires organizational
access and policy. An installed companion executable and its behavior
remain unverified.
[Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
[Palo Alto hardening control](https://docs.paloaltonetworks.com/prisma-browser/administration/manage-prisma-browser-policy-profiles/configure-prisma-browser-browser-security/configure-browser-hardening/native-messaging-hosts)
[Palo Alto extension deployment](https://docs.paloaltonetworks.com/prisma-browser/deployment/deploy-the-prisma-browser-extension)

Wayback returned three HTTP 200 captures for the exact Chrome reference.
The 8 December 2023 capture covers registration and process startup.
The two exact Palo Alto searches returned no HTTP 200 captures.
REA identified the authenticated 1.9115.0 payload as ZIP and recorded
its digest. The artifact graph returned `execution_failure`.
[Archived Chrome reference](https://web.archive.org/web/20231208180536id_/https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)

From the Civil root, run the retained PowerShell commands
`binary-inventory-command.txt` and `signature-context-command.txt` in
that order. They read CRXs beneath `extensions/filter-audit-2026-11-09/`
and execute no package code. The commands, package hashes, source
excerpts, Wayback responses and REA result are in
`extensions/filter-audit-2026-11-20/signed-binary-inventory/`.

## Prisma URL inventory after the stable refresh, 21 November 2026

The signed 1.9065.0 and 1.9115.0 packages have the same 424 unique HTTP(S)
and WebSocket URL literals after slash-escape normalization. The scanner
read 488 textual entries in 1.9065.0 and 486 in 1.9115.0. It scanned source
maps as text and did not execute package code or resolve computed URLs.

The 1.9115.0 literals include 313 entries absent from the earlier
five-vendor ledger. Signed `background.js` contains 312 of them as
catalog `redirectUrl` values. The remaining literal is the regional
asset origin, present in `background.js`, `ssoLogin.js`, and
`startup.js`. The inventory establishes where those strings occur.
Their presence alone gives no evidence of a live request or a filter
classification API.

The comparison and the catalog-context check are reproducible with
`prisma-release-url-delta-command.txt` and `prisma-url-context-command.txt`
under `extensions/filter-audit-2026-11-20/signed-binary-inventory/`.

## Reproduction and checks

Point `CIVIL_EXTENSIONS_JSON` at the retained empty array and
`CIVIL_FILTER_BUNDLES` at a fresh directory. Run
`bun misc/filterProbe/downloadBundles.ts` twice. The extraction comparison
verifies each expected ID with `verifiedCrxZip` and compares every regular
file with its signed ZIP entry.

The fresh and warm logs and comparison are
`atomic-publish-20261115-095915*.log` and
`atomic-publish-20261115-095915-matches.json` under
`extensions/filter-audit-2026-11-09/all-five-2026-11-14/`. The two Prisma
packages, feed, response headers and `archive-1.9065.0.json` are under
`extensions/filter-audit-2026-11-09/prismaBrowser/`.

`bunx vitest run misc/filterProbe misc/filters/filterBlockerMiddleware.test.ts`
passed **185 tests** with the standard cache. The log is
`test-summary-fw0w3ncv.log`. Type checking, lint, formatting and
`git diff --check` passed.
