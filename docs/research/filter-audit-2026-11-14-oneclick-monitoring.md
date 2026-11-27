# OneClick monitoring lifecycle, 14 November 2026

This pass adds **20** assertion-backed replay groups, **six** native Chrome
page groups, and a native extension stop/start experiment for OneClick 12.7.
It exercises selected cases from all five groups in the
[earlier coverage map](filter-audit-2026-11-13-oneclick-coverage.md).
It does not complete OneClick's SSO, managed-policy, or historical coverage.

## Identity and execution boundary

Each new runner verifies the retained CRX publisher proof for
`jgfbgkjjlonelmpenhpfeeljjlcgnkpe`. The package SHA-256 remains
`bc6468488ea4413c60c41fe80a92542a5a45e1d777a6c60df8be2074fb32287a`.
Executed sources are compared with the authenticated ZIP bytes. The background
SHA-256 remains
`19a673bc79454ac56c9321394ccde0b634edfdb76b3b26636ed673a9fd222ea0`.

The full signed worker handles synthetic monitoring messages, tab creation,
and shutdown in the VM replay. The existing exact module 430 fixture handles
selected timer/window cases. Signed `injected.js` and its crypto dependency
handle page-message forwarding with a recording DOM adapter. Timers dispatch
their requested callback classes explicitly; this is not a browser scheduler
or an exhaustive timing model. No SSO messages or credential payloads run.

The Chrome page experiment executes all four manifest content scripts in
order, including signed jQuery and AES libraries, with a real DOM and native
Navigation API. Chrome extension APIs are recording fixtures in that
experiment. Its six pages are intercepted inert documents. No request receives
a vendor response, and no real login state exists.

## Observed monitoring behavior

| Area | Assertion-backed observation |
|---|---|
| Launch correlation | A tab-created event schedules a 300 ms callback. Launch occurs only with a nonempty app ID and matching opener/window IDs in the selected cases. Different or absent opener IDs, different windows, and empty/missing app IDs produce no request. |
| Pending slot | The worker reads the pending app when the delayed callback executes. Metadata arriving after tab creation is accepted. A mismatch leaves the pending app available for a later matching tab. Two pending apps overwrite the same slot; the first matching callback launches the second app and consumes it. |
| Shutdown | `stopapptimers` clears existing timers and tracker objects without a close request. Later monitoring entries in the same worker produce no launch. A fresh full-worker VM accepts them again. This does not prove native suspension recovery. |
| In-flight response | A launch response arriving after shutdown can create a tracker and active timer. The replay defers that local response until after the stop message. |
| Page bridge | A valid app-timer message from the tested ClassLink origin is forwarded. The unrelated-origin control is ignored for app timers but forwarded for the stop message. Four malformed or unsupported payloads are ignored. An app-timer message without data is forwarded without data; the worker then throws if it receives that shape. |
| Missing worker fields | Missing app data or a missing sender tab throws in the full-worker callback fixture. |
| Tab movement | Attach and detach callbacks update the tracked window and leave its timer active in the selected destination fixture. They send no extra collector request. |
| Focus and idle | Losing Chrome focus with a normal window leaves its timer active. `locked` pauses it; the `idle` branch resumes it in the selected active-tab fixture. A stopped tracker with no remaining window reaches the empty-array `reduce` error. |
| Window changes | A new different window pauses the timer. Removing that window resumes the surviving normal-window tracker; a minimized window remains paused. An absent window callback value throws when its state is read. |
| Generated navigation | A singleton `from_address_bar` qualifier array closes the tracker through the source's loose string comparison. An array containing that qualifier plus `server_redirect`, or an empty array, does not close it. |

These observations characterize client behavior with local replies. They do
not establish server acceptance or justify a general URL classifier. No
Civil API client, filter middleware, or authentication behavior changed.

## Readiness and login flags in Chrome

Chrome **157.0.8103.50** reports no page errors in the six page groups.
Initial `/home` and a query-only change emit no readiness message. Navigating
to `/admin` and back to `/home` emits exactly one `extensionReady` message with
version 12.7. Repeating that round trip emits no second message. Removing the
Navigation API in the explicit negative fixture causes no error or readiness
message. Native same-document navigation is intercepted to keep the signed
scripts and fixture document alive.

The production root removes the launchpad, myapps, and login flags. The beta
root removes the corresponding beta flags. The staging root removes the
staging-clouddesktop flag twice and the staging-myapps flag once, preserving
the signed source's duplicate entry. The unrelated-origin root removes none.
These removals are recorded API calls, not mutations of a user's storage.

## Native worker restart and first-window limit

The separate native extension experiment extracts all **27** signed files and
adds the authenticated public key to the fixture manifest for the correct
unpacked ID. A fresh Windows profile has matching and unrelated inert tabs
open before the extension loads. Chrome's debugger records the four packaged
content scripts in the matching tab and none in the unrelated tab.

The harness waits for a native stopped state, starts the same service-worker
version again, then waits for its running state. The same four scripts are
parsed again in the existing matching tab; the unrelated tab remains empty.
Chrome reuses the worker target. The first harness incorrectly waited for a
new Playwright worker event and timed out. Final assertions use native
service-worker state transitions. This proves startup reinjection after the
controlled restart, not restoration of an active analytics tracker.

The first-window branch remains **partially verified**. Dispatching its exact
signed callback in the VM with one maximized normal window throws
`window is not defined`. In native Chrome, an additional observer records a
maximized normal first-window event, one window, and `typeof window` equal to
`undefined`. The attached Runtime and ServiceWorker observers capture no
corresponding vendor exception. The earlier assertion expecting that exception
failed. The receipt retains this discrepancy; it is not converted into a
claim that the vendor callback completed successfully or definitely failed.
Native callback/error-delivery behavior still needs explanation.

All native extension traffic passes through a loopback proxy that denies
ordinary requests and CONNECT. Non-loopback DNS is disabled. The two fixture
pages are fulfilled locally. No tenant account, policy, or remote reply is
supplied. The final run closes its profile and proxy.

## Evidence and verification

Artifacts remain under
`extensions/filter-audit-2026-11-10/oneclick-source-closure/`:

- `monitoring-replay.cjs` and `monitoring-replay.json` retain the 20 groups,
  exact module selection, source authentication, and fixture boundaries.
- `readiness-browser.cjs` and `readiness-browser.json` retain the six page
  groups, four source hashes, requested fixture URLs, and browser version.
- `restart-browser.cjs` and `restart-browser.json` retain native lifecycle
  states, script names before/after restart, manifest changes, and the
  first-window observation. `restart-targets.json` and
  `first-window-observation.json` preserve additional diagnostic observations.
- `restart-failure.json` and `test-summary-*.log` retain harness failures and
  subsequent successful exits. A test-summary result with zero parsed tests
  describes a standalone assertion runner; its `exit` field is the result.

Run from the repository root:

```powershell
node extensions/filter-audit-2026-11-10/oneclick-source-closure/monitoring-replay.cjs
node extensions/filter-audit-2026-11-10/oneclick-source-closure/readiness-browser.cjs
node extensions/filter-audit-2026-11-10/oneclick-source-closure/restart-browser.cjs
node extensions/filter-audit-2026-11-10/oneclick-source-closure/analytics-replay.cjs
bunx vitest run misc/filterProbe misc/filters/filterBlockerMiddleware.test.ts
```

The new runners pass their stated assertions. The earlier analytics runner
still passes **15** groups after its fixture exports were made reusable.
The required offline suite passes **180** tests across **nine** files;
`test-summary-koiswx3i.log` retains that run. The installed `caveman-blocks`
launcher selected a nonworking WindowsApps Python alias. Its existing
`test-summary.py` block was run with the installed Python 3.13 executable.
Formatting and diff checks pass. Authored functions remain at most **60** lines.

Collector URLs are the already-ledgered production/beta launch, activity,
and close paths from the [earlier audit](filter-audit-2026-11-11-oneclick.md).
This pass discovers no new endpoint or API for integration. Browser fixture
URLs do not represent additional observed vendor services.

## Completion audit

Selected client cases now have evidence in all five areas from the coverage
map. Active-tracker recovery after a native restart and the native first-window
discrepancy remain unresolved. The SSO task interpreter, pre/post-auth scripts,
credential handling, autolaunch application types, server behavior, managed
deployment, and missing signed historical packages remain outside these
results. Full product builds were not rerun because production code was
unchanged. The wider goal remains active.
