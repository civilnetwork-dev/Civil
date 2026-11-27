# Legacy package channels and browser compatibility, 14 November 2026

Google returned HTTP 200 with `updatecheck status="noupdate"` for all five
unresolved legacy IDs when queried using Civil's current Linux Omaha request.
Gopher Premium returned `status="ok"` and **1.0.0.15** as the positive control.
The earlier ChromeOS and Windows observations remain available in the
[historical package report](filter-audit-2026-11-09-history.md#five-exact-id-channel-gaps).

| Legacy target | Exact ID | Update status |
| --- | --- | --- |
| Cisco Umbrella App | `cpnjigmgeapagmdimmoenaghmhilodfg` | `noupdate` |
| Cisco Umbrella Extension | `jcdhmojfecjfmbdpchihbeilohgnbdci` | `noupdate` |
| ContentKeeper | `jdogphakondfdmcanpapfahkdomaicfa` | `noupdate` |
| Gopher Buddy | `cgbbbjmgdpnifijconhamggjehlamcif` | `noupdate` |
| Mobile Guardian | `nglbmaiijljohnphofifiodoommladkj` | `noupdate` |

## Version eligibility

Cisco's deployment guide identifies the current Cisco Security client as
`jgnjaoilojahgagddnkeankieagghabk`. Its January 2025 release note identifies
**2.2.0** as the transition to Manifest V3 and names ChromeOS **122** as the
minimum. The February 2025 archive capture preserves that text. The November
2026 deployment-guide capture confirms the exact ID. Neither archived body
contains a direct CRX link. [Archived release note](https://web.archive.org/web/20250226063257id_/https://community.cisco.com/t5/secure-access-software-release-notes/cisco-security-for-chromebook-client-2-2-0/ta-p/5253756)
· [Archived deployment guide](https://web.archive.org/web/20261109063815id_/https://www.cisco.com/c/en/us/td/docs/security/secure-access/secure-access-help/CiscoSecureAccessHelp/chromebooks-intro/deploy_the_cisco_security_for_chromebooks_client.html)

| Package | Browser version in ChromeOS request | Feed result |
| --- | --- | --- |
| Cisco Security | `121.0.6167.184` | `noupdate` |
| Cisco Security | `122.0.6261.137` | `2.2.1` |
| LanSchool Air | `109.0.5414.125` | `2.25.0.22463` |
| LanSchool Air | `122.0.6261.137` | `2.25.0.22463` |

The two offered package URLs and SHA-256 values match the retained acquisition
records. `verifiedCrxZip` authenticated both retained packages under the exact
IDs. The signed Cisco **2.2.1** manifest declares `minimum_chrome_version`
`122`. The signed LanSchool Air manifest omits that field. The Cisco pair
shows that the advertised browser version can change the feed response. The
downloader comment now records that constraint. The requests recovered no
older compatible build.

## Historical artifact leads

Five public mirror GETs returned HTTP 403. Their exact URLs and body hashes
are in the retained receipts. No historical package bytes were obtained.

| Package | Versions attempted |
| --- | --- |
| InterCLASS | `6.0.2024.0216`, `5.9.2023.1025` |
| LanSchool Air | `2.25.0.19516`, `2.25.0.20020` |
| Cisco Security | `2.2.0` |

Wayback returned **14 empty results** across the five legacy update URLs,
four ChromeOS compatibility URLs, and five mirror paths. Two Cisco
documentation searches returned captures. All **16 searches** returned a
result without lookup errors. The deployment guide exceeded the MCP text
limit. A direct archive GET returned the **39,186-byte** gzip body, which
decoded to **369,470 bytes** with SHA-256
`b101a336ad54bd2cc8349817053c8f0a7862d4de5fedc91679fc9b4fd9f29cc4`.

## Retained evidence

`extensions/filter-audit-2026-11-09/history-closure/exact-id-recheck-2026-11-14/`
contains `requests.txt`, `browser-matrix-requests.json`, the XML responses,
`historical-requests.json`, `historical-http.jsonl`, `archive-lookups.json`, and
the compressed deployment body. Each request uses public update metadata.
Exact-ID legacy delivery remains unresolved. Historical acquisition still
requires a dated artifact URL or an authorized retained signed package.

`bunx vitest run misc/filterProbe misc/filters/filterBlockerMiddleware.test.ts`
passed all **180** tests. The retained log is `test-summary-p_rp9joe.log`.
Formatting and `git diff --check` passed.
