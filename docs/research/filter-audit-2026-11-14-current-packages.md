# Fresh downloads for five extension IDs, 14 November 2026

Civil's normal downloader fetched and extracted all five packages from their
public feeds in an empty cache. It reported **five downloaded, zero cached,
zero failed**. The downloader required each package's developer-key proof to
match the configured ID. An independent pass verified the retained CRXs and
compared every extracted file with the corresponding signed ZIP entry.
All **918** files matched and no extra files appeared.

| Extension | Fresh version | Matching files |
| --- | --- | ---: |
| Prisma Browser Extension | `1.8984.0` | 498 |
| Dyknow Cloud | `7.11.38` | 310 |
| Gopher Buddy for Chrome Premium | `1.0.0.15` | 55 |
| ClassLink Analytics+ | `0.6.6` | 28 |
| ClassLink OneClick | `12.7` | 27 |

## CRX3 proof and manifest identity

The follow-up verified **13 signatures across seven packages**, including Dyknow
7.11.5 and 7.11.6. Each archive hash and signed manifest version matched its
acquisition receipt. Each declared CRX ID matched a valid developer-key proof.
Gopher Premium and both ClassLink packages also carried a valid signature from
the Chromium-pinned production Web Store publisher key. Prisma and all three
Dyknow packages each carried only their developer-key proof. Chromium's
policy and external verifier defaults use CRX3 without the extra Web Store
attestation requirement. [CRX verifier and production pin](https://chromium.googlesource.com/chromium/src/+/8fab524c63de1b2d10b0854a50f50e84c92dfa0c/components/crx_file/crx_verifier.cc#165)
· [Verifier defaults](https://chromium.googlesource.com/chromium/src/+/refs/tags/131.0.6737.1/extensions/common/verifier_formats.cc#23)

Prisma's signed manifest key derives its CRX ID. Gopher Premium and both
ClassLink manifests omit the key. Dyknow's developer key is identical across
7.11.5, 7.11.6 and 7.11.38 and derives the Crextnaut ID
`ehldjdeaoebgafllfobddbfbfpmammmc`. All three ZIP manifests contain a key
deriving the legacy ID `kmpjlilnemjciohjckjadmgmicoldglf`. Chromium's CRX
unpacker writes the verified developer key to the installed manifest. Direct
unpacked loading uses the manifest key for ID consistency, which explains
the fixture change in the [native startup report](filter-audit-2026-11-13-native-startup.md#package-identity-and-environment).
This source comparison does not verify any managed installation.
[Chromium unpacker](https://chromium.googlesource.com/chromium/src/+/f1077d77da651305f5ab53fadaf60f1c7e420753/extensions/browser/sandboxed_unpacker.cc)
· [Chrome manifest-key documentation capture](https://web.archive.org/web/20231224232757id_/https://developer.chrome.com/docs/extensions/reference/manifest/key)

Wayback returned captures for the manifest-key documentation and empty results
for the four queried Chromium source URLs. The December 2023 body describes
using the manifest key to retain a consistent development ID. The complete
proof fingerprints, archive results and offline PowerShell command are retained
as `crx-proof-provenance.json` and `crx-proof-command.txt` in the evidence directory.

## Current feed evidence

The downloader now checks the XML update version against the version inside the
authenticated archive before writing any files. Omitted trailing zero components
compare equally. An update record without a version still uses the existing
ID and signature checks. The ordinary downloader passed with all five feeds and
a fresh cache after this change. The five manifest versions matched the table
above. The result is retained in `version-bound-20261114-202756.log`. The
offline probe suite passed **183 tests** after the change, including three
new extraction cases. See `test-summary-hjq6u62a.log`.

Wayback supplied the 2024 Chrome hosting guidance on matching the packaged
manifest and the 2023 version reference on comparing version components. The
pinned Chromium comparator URL returned no captures. See
`version-contract-archives.json`. [Hosting guidance capture](https://web.archive.org/web/20240207154319id_/https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux)
· [Version reference capture](https://web.archive.org/web/20231208180842id_/https://developer.chrome.com/docs/extensions/reference/manifest/version)

Google's exact-ID Omaha response for Gopher Premium was a **799-byte** XML
document with `status="ok"`. Its codebase delivered an **11,550,203-byte**
CRX that matched the retained package byte for byte. The CRX passed
`verifiedCrxZip` for `becdplfalooflanipjoblcmpaekkbbhe`. This confirms the
Premium distribution path as of this run. Delivery for the separate legacy
ID `cgbbbjmgdpnifijconhamggjehlamcif` remains unresolved.

Wayback MCP returned no captures for the three exact Omaha request URLs used
by Civil for Gopher Premium and both ClassLink extensions. It also returned
no captures for the current Gopher Premium artifact URL. All four lookups
returned results without transport errors. The older storefront captures
continue to supply version metadata. [Storefront history](filter-audit-2026-11-12-storefront-history.md)

## Package and listing dates

The retained CRX hashes match the proof receipts. These dates come from the
latest file entry in each signed ZIP, the retained package delivery headers,
and the exact-ID public Chrome Web Store listings. ZIP entry times carry no
timezone here. HTTP `Last-Modified` describes the delivered representation and
the Store's Updated field describes its listing. Publication dates cannot be
derived from file timestamps. [PKWARE ZIP specification](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT)
· [HTTP Last-Modified semantics](https://www.rfc-editor.org/rfc/rfc9110.html#name-last-modified)

| Extension | Version | Latest signed ZIP file date | Delivery Last-Modified (UTC) | Store Updated |
| --- | --- | --- | --- | --- |
| Prisma Browser Extension | 1.8984.0 | 7 Nov 2026 | 7 Nov 2026 21:45:08 | — |
| Dyknow Cloud | 7.11.5 | 5 Feb 2025 | Omitted | — |
| Dyknow Cloud | 7.11.6 | 5 Feb 2025 | Omitted | — |
| Dyknow Cloud | 7.11.38 | 17 Sep 2026 | Omitted | — |
| Gopher Buddy for Chrome Premium | 1.0.0.15 | 1 Jan 1980 | 14 Apr 2025 15:23:50 | 21 Apr 2025 |
| ClassLink Analytics+ | 0.6.6 | 21 Oct 2026 | 21 Oct 2026 15:05:05 | 23 Oct 2026 |
| ClassLink OneClick | 12.7 | 31 Jul 2026 | 18 Aug 2026 14:28:03 | 1 Sep 2026 |

All 55 Gopher entries have the ZIP epoch timestamp. The Dyknow 7.11.5 and
7.11.6 manifest entries differ by 43 minutes and 30 seconds. Three fresh
GETs returned HTTP 200 and reproduced the Dyknow package hashes. Each supplied
a response `Date` and omitted `Last-Modified`. The [Dyknow history](filter-audit-2026-11-11-dyknow-history.md)
records exact acquisition URLs and the remaining publication-date gap.

The raw delivery headers, three live exact-ID store pages, two April OneClick
captures and `metadata.json` are in
`extensions/filter-audit-2026-11-11/new-vendor-history/delivery-dates-2026-11-14/`.
Reproduce the ZIP time extraction with `python -m zipfile -l <retained-crx>`
after confirming the CRX hash against `crx-proof-provenance.json`.

## Offline replay

The existing isolated child runner loaded each fresh extraction against the
stub document and the retained, hash-checked service-worker response.
All **ten** final observations retained their page marker and showed no
block under the fixture inputs. Each child passed the detached-rejection
collector control. No actual detached rejection or network escape appeared.
The raw Bun observations still record unavailable VM-level containment.
The assessed results use the verified process collector for that one gap.
[Runner contract](filter-audit-2026-11-09-probe.md)

The first Gopher proxy child exited on a Windows `EPERM` read of a `happy-dom`
dependency. The isolated retry completed. The five-package cache also lacked
18 legacy fixtures required by the full probe suite. That run reported 18
missing-bundle failures and 162 passes. The standard cache run passed all
**180** tests across **nine** files. The ten isolated observations supply the
fresh-package coverage, including OneClick, which the ClassLink vendor row
does not select.

## Reproduction and retained evidence

Set `CIVIL_EXTENSIONS_JSON` to a file containing `[]` and
`CIVIL_FILTER_BUNDLES` to a new empty directory. Run
`bun misc/filterProbe/downloadBundles.ts` from the repository root. This
selects Civil's five added entries. Use the standard complete cache for
`bunx vitest run misc/filterProbe misc/filters/filterBlockerMiddleware.test.ts`.

The receipts are under `extensions/filter-audit-2026-11-09/all-five-2026-11-14/`.
`download.log` records the CLI outcome and `identity.json` records matching
file counts and retained CRX hashes. `gopher-premium-update.xml`,
`gopher-premium-current.crx`, and `archive-omaha.json` preserve the Google feed,
publisher-signed artifact, and Wayback results. The raw isolated runner
stdout and stderr are grouped by extension and document. Files ending in
`proxy-retry.out` contain the final retry observations. The standard suite
log is `test-summary-l3cpcjf5.log`.

The fresh packages establish current delivery on the tested update requests.
Older signed releases, managed installation, and tenant service behavior
remain open.
