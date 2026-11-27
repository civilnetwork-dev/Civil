# Prisma stable feed and historical package search, 14 November 2026

The [15 November stable refresh](filter-audit-2026-11-15-bundle-publication.md)
authenticates 1.9065.0 and confirms the previous 1.8984.0 artifact remains
available. The observations below describe the earlier samples.

The public stable feed returned HTTP 200 with **361 bytes** of XML. Its app
entry for `dbpnkcjkchadgbgihmmolkjcgjkodoaf` lists version **1.8984.0** and
points to a separate HTTPS artifact. That request returned HTTP 200 with
**8,288,619 bytes** and `application/x-chrome-extension`.
[Stable feed](https://hawkeye-extensions.talon-sec.com/crx/iopqrweunlsadkfcmvkfdhsja?prodchannel=stable)

Civil's catalog treated the first response as the package, so a fresh
download passed XML bytes to CRX extraction. The catalog now uses the existing
manifest path. That path scopes the codebase to the expected app ID and
verifies the signed package before extraction. The catalog test asserts the
feed type. Both fresh response bodies match their earlier retained copies
byte for byte.

| Retained evidence | SHA-256 |
| --- | --- |
| `stable-feed-2026-11-14.xml` | `f27a4f37b6f955cbbe3fc44caaa8ffdc133f6c00610b1fd8ffe1257db786a3b5` |
| `stable-package-2026-11-14.crx` | `c1909819e6fbd9bab8e9f316ab2099d80cb384d19b764b3983948e33b19a85e7` |
| `deployment-20260130180302.html` | `fb918690124868878122e2d0f0dbf76481786a80440499a10776413a0e26b490` |

## Historical search

Wayback MCP recorded **eight** searches. Five returned empty results. Two
artifact prefix searches timed out and remain unresolved. The old vendor
deployment page returned four captures, including one redirect. The earliest
body inspected is dated **30 January 2026**. The MCP response stopped before
the deployment instructions, so a direct archive GET retrieved the full
**297,033-byte** HTML. It describes generating deployment files in Strata
Cloud Manager and supplied no version-specific CRX link. The dated capture
establishes documentation history. The current removal guide independently
lists the extension's authenticated ID.
[Archived deployment guide](https://web.archive.org/web/20260130180302id_/https://docs.paloaltonetworks.com/prisma-access-browser/deployment/deploy-the-prisma-access-browser-extension/)
· [Current removal guide](https://docs.paloaltonetworks.com/prisma-browser/deployment/deploy-the-prisma-browser-extension/removing-the-prisma-browser-extension)

An older signed build still requires a dated artifact URL, an authorized
retained package, or publisher release history with package bytes. A current
feed response and an archived deployment guide cannot establish which build
was served on a historical date.

### Version 1.244.0 follow-up, 15 November 2026

Palo Alto names extension version `1.244.0` in its policy documentation.
Using the current stable artifact naming pattern with that version returned
HTTP 403 and a 111-byte XML `AccessDenied` response. The exact candidate and
the narrower `1.244.*` artifact prefix returned no Wayback captures. The
Google update service returned HTTP 200 with `error-unknownApplication` for
the same extension ID in the tested update request. The exact Google request
also returned no captures. [Publisher version reference](https://docs.paloaltonetworks.com/prisma-browser/administration/manage-prisma-browser-policy-rules/manage-prisma-browser-access-and-data-control-rules)

Palo Alto's article dated 11 February 2025 names the extension. The
17 March 2025 Wayback capture contains that article. The August 2024 launch
capture concerns the full browser. A direct CRX URL search found no link in
either body. Two complete archive GETs supplied the bodies after the MCP
responses hit their size cap. The 1.244.0 release date remains unknown.
Stable 1.8984.0 remains the only authenticated build.
[Archived extension article](https://web.archive.org/web/20250317192323id_/https://www.paloaltonetworks.com/blog/sase/the-new-cybersecurity-duo-prisma-access-browser-and-its-extension/)
· [Archived full-browser launch](https://web.archive.org/web/20240815152555id_/https://www.paloaltonetworks.com/blog/2024/08/sase-prisma-access-browser-now-available/)

`archive-historical-1.244.0.json` records the candidate URLs, response
hashes and archive receipts. Repeat the public GETs with those exact URLs
and inspect the HTTP and XML status before attempting CRX verification.

## Verification

The response bodies and `archive-distribution-2026-11-14.json` are under
`extensions/filter-audit-2026-11-09/prismaBrowser/`. For the live sample,
the production `codebaseForApp` selected the exact HTTPS artifact for
the configured app ID. `verifiedCrxZip` authenticated the fresh CRX and
unpacking its ZIP yielded manifest version **1.8984.0** and **498** files.
Civil's normal `bun misc/filterProbe/downloadBundles.ts` entry point then
downloaded Prisma into a fresh audit cache. The other four entries used
retained cache markers for this run. The CLI reported one downloaded, four
cached, and zero failed. The extracted manifest and file count matched the
independent package check. The CLI output directory is
`extensions/filter-audit-2026-11-09/prisma-download-aa912d315485465b95d5c7483cc41e6c/`.

```powershell
bunx vitest run misc/filterProbe misc/filters/filterBlockerMiddleware.test.ts
bunx tsc --noEmit
```

The offline suite passed **180** tests across **nine** files. Type checking,
format checks for both changed source files, and `git diff --check` passed.
The retained suite log is `test-summary-45m0s7ze.log`. This pass covers
distribution and package validation. Managed installation and tenant policy
remain unverified.
