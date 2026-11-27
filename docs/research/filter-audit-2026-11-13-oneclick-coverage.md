# OneClick 12.7 remaining non-SSO coverage, 13 November 2026

The retained analytics replay does not complete OneClick's non-SSO coverage.
Several important monitoring branches remain locally testable without a
tenant account. This pass maps those gaps from source; it does not execute
the extension or establish runtime outcomes.

The [14 November follow-up](filter-audit-2026-11-14-oneclick-monitoring.md)
adds selected replay and native-browser evidence in all five areas below.
Active-tracker recovery and the native first-window discrepancy remain open.
This map is retained as the source-based plan that preceded those checks.

## Evidence and scope

Sources and existing receipts are under
`extensions/filter-audit-2026-11-10/oneclick-source-closure/`.
The package is under
`extensions/filter-audit-2026-11-09/classlinkOneClick/`.

- The current CRX hash still matches the previously authenticated 12.7
  package: `bc6468488ea4413c60c41fe80a92542a5a45e1d777a6c60df8be2074fb32287a`.
- A read-only hash check matched **27** unpacked files to `identity.json`.
  All **5** JavaScript files matched `source-graph.json`; regenerating their
  readable text in memory matched the retained derivatives byte-for-byte.
  This pass did not repeat signature verification.
- `analytics-replay.json` contains **15** assertion-backed groups. Its worker
  selection is only module 430, original source offsets `[85, 6274)`.
  `analytics-replay.cjs` calls `appAnalyticsLaunch` directly. It does not
  exercise the outer worker's message bridge or startup code, nor
  `injected.js`; its separate content-script test covers `detection.js`.
- `source-graph.json` explicitly describes a syntax inventory, not a sound
  dynamic call graph. Retained REA evidence has partial semantic coverage.
  Readable line references below are inspection aids, not runtime evidence.

No product files changed. No old `replay.cjs` draft, SSO task payload, tenant
request, credential flow, or vendor page was executed.

## Prioritized local validation

All line references below use `background.js.readable.txt` or
`injected.js.readable.txt` in the source-closure directory. Original offsets
are half-open UTF-8-decoded source ranges recorded in `source-graph.json`.

| Priority | Uncovered branch and static source | Next bounded validation |
|---|---|---|
| 1 | Monitoring entry: worker lines 754–757 and 920–926. An `initiate-apptimer` message stores one pending app record. A tab-created callback waits 300 ms and checks app ID, window ID, and opener tab ID before calling analytics. The creation listener is original `[19046, 19240)`; message listener is `[19241, 22843)`. | Use the full signed worker with network intercepted. Submit synthetic app metadata and dispatch tab-created events with matching and mismatched opener/window IDs. Cover two pending apps, two new tabs, and ordering around the delayed callback. Assert which launch requests occur. This closes a real gap left by directly invoking `appAnalyticsLaunch`. |
| 2 | Monitoring shutdown and page bridge: worker lines 938–940 clear every tracker and set the worker-local enable flag false. Content-script lines 423–465 parse page messages; the stop branch precedes the origin check used for other message types. The page-message listener is original injected source `[21793, 22668)`. | Use an inert local page fixture for accepted, rejected, malformed, and missing message fields. Record forwarding only. Separately test worker shutdown with synthetic trackers, then a later monitoring entry and a fresh worker instance. Assert whether teardown sends a close request and when monitoring can resume. Preserve the source's actual checks; do not add fixture-only validation. |
| 3 | Remaining analytics lifecycle: worker lines 76–104 handle focus loss and window selection; lines 122–139 handle window creation/removal and tab attach/detach; lines 142–156 handle navigation and idle changes. Original focus function starts at 2476; attach/detach listeners are `[5051, 5255)` and `[5256, 5460)`. Existing replay only covers lock/active, minimize, tab activation, typed navigation, and selected negative navigation cases. | Extend the existing analytics fixture with tab movement, window removal, `WINDOW_ID_NONE`, no remaining non-minimized window, and Chrome callback failures. The focus branch uses `reduce` without an initial value; record empty-input behavior rather than assuming recovery. Test `idle` separately from `locked`, and generated navigation with singleton and multiple qualifiers; the source compares the whole qualifiers value to a string. |
| 4 | Worker startup and restart: lines 951–957 access `window.location.host` inside the maximized/normal first-window callback. Lines 958–967 reinject manifest scripts into existing tabs matching the ClassLink host expression. Original callbacks are `[22844, 23434)` and `[23480, 24290)`. Trackers and pending app state are local variables. | In fresh native MV3 worker runs, observe the first-window callback and restart with open tabs. Capture any missing-`window` error and reinjection requests. Test matching and unrelated tab URLs without loading remote content. Determine whether tracking resumes from actual subsequent events; source-local state alone does not prove browser restart behavior. |
| 5 | Page readiness and stored launch state: injected lines 466–477 register a one-shot Navigation API listener for a pathname change to `/home`, publish the extension version, and clear login flags on other matching page branches. Original navigation listener is `[22731, 23037)`; storage removal is `[23742, 23771)`. | Use inert page fixtures for Navigation API present/absent, initial `/home`, pathname transition, repeated transitions, and production/beta/staging flag selection. Record posted readiness messages and storage mutations. Avoid autolaunch and SSO task execution. |

The smallest next experiment is priority 1. It tests the missing link between
an app launch event and the already-observed collector requests, using only
synthetic metadata and intercepted requests. Priority 3 can reuse the
existing analytics fixture without introducing another harness.

## Enforcement and SSO boundary

The inspected manifest has no `webRequest` or `declarativeNetRequest`
permission. The worker's explicit `fetch` call remains the analytics sender
already covered by the earlier report. This pass found no separate
URL-classification or URL-blocking branch in the inspected vendor-specific
worker and content-script paths. That is a bounded source finding, not a
claim about server policy or every possible task payload.

`injected.js` lines 238–324 contain a trust prompt for SSO on a page with
ClassLink-linked resources. Its callback can continue into the SSO handler;
it should not be relabeled as a general web-filter block page. The task
interpreter, pre/post-auth scripts, credentials, autolaunch application
types, and signout navigation remain outside this non-SSO pass. Their
presence is visible statically but does not supply execution evidence.

## Completion boundary

The remaining work is **not all tenant-blocked**. The five local validation
groups above can establish client behavior with synthetic state and denied
external traffic. Real collector acceptance, tenant-issued metadata,
server redirects, managed deployment policy, and real SSO interoperability
still need their respective external environments. Signed historical
versions remain a separate acquisition gap.

Verification for this pass: package/file/derivative integrity assertions
passed; source and existing replay assertions were inspected. No new
behavioral replay or native-browser result is claimed here. See
[the earlier analytics report](filter-audit-2026-11-11-oneclick.md) for the
retained controlled observations and their limits.
