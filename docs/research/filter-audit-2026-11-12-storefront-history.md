# Archived Chrome Web Store version evidence, 12 November 2026

Thirteen archived Chrome Web Store listings establish dated metadata for the
exact Gopher Premium, ClassLink Analytics+, and ClassLink OneClick IDs.
The stored pages contain no version-specific package links.

| Listing | Archive date | Version | Store's Updated field |
| --- | --- | --- | --- |
| [Gopher Premium](https://web.archive.org/web/20250710195548id_/https://chromewebstore.google.com/detail/gopher-buddy-for-gopher-f/becdplfalooflanipjoblcmpaekkbbhe/) | 10 July 2025 | 1.0.0.15 | 21 April 2025 |
| [ClassLink Analytics+](https://web.archive.org/web/20250710195607id_/https://chromewebstore.google.com/detail/classlink-analytics%2B/ihidolefpgnimlmgfljonacidpkmbhcl) | 10 July 2025 | 0.6.2 | 1 September 2024 |
| [ClassLink OneClick](https://web.archive.org/web/20190819230412id_/https://chrome.google.com/webstore/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 19 August 2019 | 8.1.1 | 24 July 2019 |
| [ClassLink OneClick](https://web.archive.org/web/20191018163739id_/https://chrome.google.com/webstore/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 18 October 2019 | 8.9 | 23 September 2019 |
| [ClassLink OneClick](https://web.archive.org/web/20191210132047id_/https://chrome.google.com/webstore/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 10 December 2019 | 8.9 | 23 September 2019 |
| [ClassLink OneClick](https://web.archive.org/web/20191216054706id_/https://chrome.google.com/webstore/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe?hl=en) | 16 December 2019 | 8.9 | 23 September 2019 |
| [ClassLink OneClick](https://web.archive.org/web/20240118053332id_/https://chromewebstore.google.com/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 18 January 2024 | 10.8 | 2 December 2022 |
| [ClassLink OneClick](https://web.archive.org/web/20240521013535id_/https://chromewebstore.google.com/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 21 May 2024 | 12.2 | 8 May 2024 |
| [ClassLink OneClick](https://web.archive.org/web/20240616124023id_/https://chromewebstore.google.com/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 16 June 2024 | 12.2 | 8 May 2024 |
| [ClassLink OneClick](https://web.archive.org/web/20241208103711id_/https://chromewebstore.google.com/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe/) | 8 December 2024 | 12.3 | 24 August 2024 |
| [ClassLink OneClick](https://web.archive.org/web/20250311220629id_/https://chromewebstore.google.com/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 11 March 2025 | 12.5 | 21 January 2025 |
| [ClassLink OneClick](https://web.archive.org/web/20250405005821id_/https://chromewebstore.google.com/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 5 April 2025 | 12.5 | 21 January 2025 |
| [ClassLink OneClick](https://web.archive.org/web/20250422044443id_/https://chromewebstore.google.com/detail/classlink-oneclick-extens/jgfbgkjjlonelmpenhpfeeljjlcgnkpe) | 22 April 2025 | 12.5 | 21 January 2025 |

The 12.5 store Updated field differs from the previously recorded mirror
timestamp of 17 December 2024. Both values are retained with their source.
The April listings were decoded from complete archive responses in the
[package dating follow-up](filter-audit-2026-11-14-current-packages.md#package-and-listing-dates).
The 5 April body arrived gzip-encoded.

## Package acquisition

The known mirror download pattern supplied nine candidate URLs. All nine
returned HTTP 404 and had no captures in their exact Wayback searches.

| Extension | Candidate versions |
| --- | --- |
| Gopher Premium | 1.0.0.12 |
| ClassLink Analytics+ | 0.5.04, 0.6.0, 0.6.1, 0.6.2 |
| ClassLink OneClick | 12.2, 12.3, 12.5, 12.6 |

The storefronts refer to the generic Google update feed. Its archived
October 2010 response has a protocol 2.0 envelope and a day-start value
with no app or package entry. The recovered listings establish version
metadata. Historical package bytes still require an authenticated archive
or retained Chrome installation. [Generic feed capture](https://web.archive.org/web/20101026103732id_/https://clients2.google.com/service/update2/crx/)

### OneClick 12.5 delivery leads

Both April 2025 bodies yielded the generic update URL after HTML entity
decoding. Neither contains a versioned CRX or Google CDN blob URL.
A Wayback prefix search on the Chrome CDN path, filtered by the OneClick
ID and the 2024–2025 release window, timed out after 30 seconds.

- Softpas serves a 12.5 listing with a disabled download control. Its
  referenced CRX4Chrome asset is a screenshot. Wayback captured the
  screenshot and returned no captures for the Softpas listing. [Softpas listing](https://classlink-oneclick-extension-for-chrome.en.softpas.com/)
- Direct Chrome-Stats GETs for the version index and 12.5 source view
  returned HTTP 403. The indexed source view requested 12.5 but displayed a
  12.6 manifest. The exact source URL had no Wayback captures. [Indexed source view](https://chrome-stats.com/d/jgfbgkjjlonelmpenhpfeeljjlcgnkpe/source?version=12.5&versionCode=12.5)
- ExtHunter's indexed listing shows 12.7. The direct request timed out
  and its exact Wayback search returned no captures. [ExtHunter listing](https://exthunter.com/extension/classlink-oneclick-extens-jgfbgkjj-jgfbgkjj)

The current local bundle cache also contains 12.7. No signed 12.5 candidate
was obtained. The response hashes and nine exact or prefix search receipts
are retained in `extensions/filter-audit-2026-11-11/new-vendor-history/oneclick-12.5-leads-2026-11-14/`.

### OneClick Manifest V3 transition lead, 20 November 2026

An independent change index places OneClick's Manifest V3 transition at
12.1. Its version table dates 12.1 to 2 May 2024 and its change log
records broader host access on 3 May. Chrome-Stats also dates 12.1 to
2 May and marks the package as Pro-only. Extension Auditor's indexed
permission hashes group 12.1 with 12.2, 12.3, 12.6 and 12.7, and group
10.3 through 10.8 separately. Permission hashes describe declarations.
These observations identify 12.1 as a candidate transition build. Its
signed manifest and runtime behavior still need verification.
[Change index](https://www.chromeextensions.org/classlink-oneclick/)
[Chrome-Stats download index](https://chrome-stats.com/d/jgfbgkjjlonelmpenhpfeeljjlcgnkpe/download)
[Extension Auditor listing](https://extensionauditor.com/scan/classlink-oneclick-extension-jgfbgkjjlonelmpenhpfeeljjlcgnkpe)

Extension Auditor's live listing returned HTTP 403. The Google update
link in its indexed listing redirected to a versioned CDN blob and
returned a 147,542-byte CRX. `verifiedCrxZip` authenticated the expected
OneClick ID. Its 27 files belong to 12.7, and the entire CRX matches the
retained 12.7 package byte for byte. No historical CRX was obtained.

The 14 exact Wayback searches returned five capture lists and nine
empty results. Empty results include the index, the update and blob
URLs, and three Web Store URL variants scoped to 25 April through 20 May
2024. The archived ExtensionCrawler describes tooling for building
local CRX archives. The archived Chrome-Stats export page covers CSV
data. The current TWEB artifact repository provides feature vectors.
Its selected Wayback replay returned HTTP 404 despite an HTTP 200 index
entry. None of these checked sources supplied signed 12.1 bytes.
[ExtensionCrawler capture](https://web.archive.org/web/20201224005341id_/https://github.com/logicalhacking/ExtensionCrawler)
[CSV export capture](https://web.archive.org/web/20250601202434id_/https://chrome-stats.com/chrome/raw-data)
[TWEB research artifacts](https://github.com/its-not-easy/tweb25)

The public listing body, download headers, authenticated control and
Wayback receipts are under
`extensions/filter-audit-2026-11-11/new-vendor-history/alternate-sources-2026-11-20/`.
To reproduce the control, fetch `googleUpdateUrl` from
`alternate-sources.json` with `curl.exe --location`. Verify the returned
bytes with `verifiedCrxZip` from `misc/filterProbe/crxSignature.ts`,
then compare the ZIP manifest and CRX SHA-256 with `signed-control.json`.
Checking the reported transition itself requires a signed 12.1 CRX
from an authorized archive or a retained installation package.

### Public manifest datasets, 15 November 2026

The 15 April 2025 Web Store export contains three of the ten exact IDs
checked. An older point-in-time export also supplied three earlier
manifests. The April date identifies the collection, and the older
export supplies version evidence without a package release date.
[April export](https://github.com/bored-engineer/chrome-extensions/releases/tag/2025-04-15)
· [Older export](https://github.com/mandatoryprogrammer/chrome-extension-manifests-dataset)

| Extension | Exact ID | Older manifest | April 2025 manifest |
| --- | --- | --- | --- |
| ContentKeeper | `jdogphakondfdmcanpapfahkdomaicfa` | 2.1.3 (MV2) | 2.1.4 (MV2) |
| ClassLink OneClick | `jgfbgkjjlonelmpenhpfeeljjlcgnkpe` | 10.3 (MV2) | 12.5 (MV3) |
| Mobile Guardian | `nglbmaiijljohnphofifiodoommladkj` | 2.2.7 (MV2) | 2.2.68 (MV2) |

The April OneClick manifest matches the independently verified 12.7 CRX
manifest in every parsed field except `version`. The April ContentKeeper
and Mobile Guardian manifest files also match their retained same-version
cache files byte for byte. The three other legacy-ID requests against
the older export returned HTTP 404. The exports add manifest evidence.
Historical package signatures and runtime equivalence still require the
signed CRXs for the newly documented versions.

Wayback returned four capture lists and 17 empty results across 21 exact
queries. This includes empty results for the April release asset, six
exact-ID pages on the old Chrome Extensions Archive and six raw older-export
manifest URLs. The February 2019 archive index replay identifies the final
listing update as 31 January 2019. The index replay yielded a partial body
through MCP. The complete 2019 catalog pages are analyzed below.
[Archived index](https://web.archive.org/web/20190201031917id_/https://crx.dam.io/)

The release asset was 35,251,582 bytes with SHA-256
`5265fd618e956f937b11a0cd0f3af00d717225f3aef5642170ca8f4d3aee90bf`.
Download [the published tarball](https://github.com/bored-engineer/chrome-extensions/releases/download/2025-04-15/manifests.tar.bz2),
then list it with `tar -tjf manifests.tar.bz2`. Extract an exact member with
`tar -xjf manifests.tar.bz2 <extension-id>.json`. The input archive, extracted
files, HTTP results, comparison outputs and Wayback receipts are retained
under `extensions/filter-audit-2026-11-09/history-closure/public-datasets-2026-11-15/`.

### Chrome catalog and storefronts from 2019

The three March catalog pages contain 150,000 distinct extension links.
The first page lists the exact IDs for ClassLink OneClick, CKAuthenticator
and Mobile Guardian. The February root capture lists the same three.
The three detail links return HTTP 404 today, and Wayback has no captures
for those exact links on either catalog hostname. Wayback also returned
no captures under their respective package-directory prefixes. Among
the other legacy IDs, the Cisco Umbrella Extension prefix returned an empty
result. Cisco Umbrella App and legacy Gopher Buddy prefix lookups timed out.
[March page 1](https://web.archive.org/web/20190321102558id_/https://crx.dam.io/index.html)
· [Page 2](https://web.archive.org/web/20190321102718id_/https://crx.dam.io/pages/2.html)
· [Page 3](https://web.archive.org/web/20190321102807id_/https://crx.dam.io/pages/3.html)

The four 2019 OneClick storefront bodies in the table identify the same
canonical extension ID. Each embeds a version in `meta[itemprop="version"]`
and a visible Updated date in the details block. The only package delivery
reference found in each was the generic Google feed. The recovered 8.1.1
and 8.9 dates establish storefront history. The signed CRXs remain missing.

The decoded HTML bodies, SHA-256 receipts, exact-ID matches, live HTTP results
and Wayback search outcomes are in the `archive-2019/` subdirectory of the
retained public dataset evidence. Fetch a catalog or storefront body from
its raw Wayback link with `curl.exe --compressed --location --output`, then
check `index-matches.json` or `oneclick-2019-store-metadata.json` against the
retained body.

## Evidence and reproduction

The 12 November Wayback MCP batch returned captures for seven searches
and empty results for 21. It covered current and legacy storefront slugs, publisher
support, mirror leads, and update feeds. The seven relevant storefront
responses exceeded the MCP body limit. Direct archive GETs retained each
body at the requested timestamp. The offline parser checks each retained
file against its delivery hash before reading the extension ID and
visible listing metadata.

From the Civil root:

```powershell
bun extensions/filter-audit-2026-11-11/new-vendor-history/fetch-storefront-history.ts
bun extensions/filter-audit-2026-11-11/new-vendor-history/fetch-storefront-history.ts --later
node extensions/filter-audit-2026-11-11/new-vendor-history/read-storefront-history.cjs
```

The first two commands require network access. The source bodies, Wayback
receipts, HTTP receipts, and `storefront-metadata.json` are in
`extensions/filter-audit-2026-11-11/new-vendor-history/`. The authenticated
package count is unchanged.
