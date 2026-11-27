# ClassLink sign-in

ClassLink is an optional OpenID Connect provider. Anonymous browsing and Patreon
continue to work when it is disabled. Civil never collects a school password;
authentication, district routing and MFA happen on ClassLink's pages.

## Deployment prerequisites

Obtain a registered ClassLink OIDC client and approval for the districts that will
use it. Configure all of the following in the server environment:

```dotenv
BETTER_AUTH_URL=https://civil.example
CLASSLINK_ISSUER=https://issuer-assigned-to-your-client.example
CLASSLINK_CLIENT_ID=registered-client-id
CLASSLINK_CLIENT_SECRET=registered-client-secret
```

Register exactly `https://civil.example/api/auth/callback/classlink` as the redirect
URI. Use the issuer assigned to the client: Civil discovers the authorization,
token and JWKS endpoints from `CLASSLINK_ISSUER/.well-known/openid-configuration`.
Set `CLASSLINK_ISSUER` to the exact issuer assigned to the registered client
and published in its discovery document. A district's LaunchPad page serves
user sign-in. New Partner Portal connections use ClassLink's current login
address. Confirm the assigned issuer independently of that address.
[ClassLink Partner Portal release notes](https://help.classlink.com/s/article/pp-release-notes)

Leave all three `CLASSLINK_*` variables empty to disable the feature. Partial
configuration fails startup with the missing names. Enabling it requires an
explicit `BETTER_AUTH_URL` containing only the canonical origin. URLs require
HTTPS; HTTP localhost is allowed only outside production. Docker Compose forwards
these optional variables. Apply `bun run db:migrate` before enabling sign-in.
The ClassLink identity index permits one owner per issuer and subject. If older
ClassLink rows already contain duplicate identities, resolve their ownership
before applying the index. The migration preserves the existing rows.

The client must support authorization code flow with PKCE S256, `openid profile
email` scopes, OIDC nonce binding, and signed ID tokens. The ID token must contain
the configured `iss` and a nonempty immutable `sub`. Civil uses the issuer and
subject together as the provider account identity. A valid email can come from
the verified ID token or the discovery-declared UserInfo endpoint. UserInfo is
fetched only when signed claims lack a valid email, using the access token over
HTTPS, with redirects disabled and a five-second budget for discovery and profile
retrieval. Its `sub` must exactly match the verified ID-token subject. Malformed
profiles, missing email, discovery issuer mismatch, request failures and timeouts
reject sign-in. Local email verification requires the boolean `true` for the
email supplied by that source; a missing verification claim never implies it.
Invalid signatures, issuer, audience, expiry or nonce reject sign-in before any
UserInfo claims can be used. Civil accepts only its registered client ID in
`aud`, whether encoded as a string or an array. If the token supplies an
authorized party (`azp`), it must also match the configured client ID.
[OpenID Connect ID token validation](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation)

Discovery must publish an issuer and usable JWKS metadata; unavailable discovery
does not downgrade verification. A client with different claim behavior needs
validation against its documented OIDC contract before deployment.

## User and account behavior

`GET /api/authProviders` returns only `{ "classlink": true }` or
`{ "classlink": false }`, with caching disabled. ClassLink is advertised only
when configured and the request reaches the canonical auth origin. Mirrors keep
anonymous browsing; they cannot start or complete ClassLink authentication and
Civil does not relay a completed session to a mirror.

The capability reports deployment configuration. Better Auth can skip
registration when discovery fails. Civil's Better Auth patch applies the
existing ten-second discovery retry deadline at startup too, so an unavailable
provider cannot hold session requests indefinitely. A subsequent sign-in or
account-link request retries discovery for that provider. Until it succeeds,
ClassLink sign-in and linking return `PROVIDER_NOT_FOUND`.
[Better Auth discovery behavior](https://better-auth.com/docs/plugins/generic-oauth)

For TLS termination at a reverse proxy, set `REVERSE_PROXY=true` and keep
Civil's HTTP listener reachable only by the trusted proxy. Preserve the public
`Host` header and overwrite `X-Forwarded-Proto` with the external scheme or
append that scheme as its last value. ClassLink uses that last value and the
request host to check the canonical origin for availability, sign-in, and
callbacks.

Sign-in uses Better Auth's `/api/auth/sign-in/social` with provider `classlink`.
An existing signed-in user can explicitly link ClassLink using
`/api/auth/link-social`; the newly authenticated ClassLink email may differ from
the existing primary email. Linking preserves that primary email. Fresh ClassLink
authentication is requested with `prompt=login`; client-supplied ID-token shortcuts
and extra authorization parameters are rejected. Email matching never implicitly
links two accounts. An identity already linked to someone else cannot be moved.

Signing an anonymous visitor into a registered account moves their recorded visits
and district-contribution ownership before deleting the anonymous user. An
administrator's ban follows the conversion; an existing target ban is preserved.
Conversion never copies administrator privileges. Provider claims and request
bodies cannot set Civil's administration or ban fields.
Anonymous visitors use sign-in to convert; explicit account linking requires a
registered Civil account. If transfer fails, the new session is revoked and the
anonymous user is retained for a later retry.

Sign-out clears the Civil session only. It never signs the user out of ClassLink
or other school applications.

## Verification before enabling a live client

The automated suite exercises signed mock OIDC callbacks and account rules without
real ClassLink credentials. Cancellation returns to Settings with `access_denied`,
skips the token exchange and consumes the callback state without creating an
account or session.
An expired startup discovery request leaves ordinary session lookup available.
The next ClassLink sign-in retries discovery and can establish a session.

On 20 November 2026, the three ClassLink test files passed all 77 tests
with the current BetterAuth 1.7.27 dependency. Run
`bunx vitest run misc/database/classlink.test.ts misc/database/classlinkUserInfo.test.ts misc/database/classlinkFlow.test.ts`
to repeat this check. Its output is retained in
`extensions/filter-audit-2026-11-09/classlink-auth-tests-2026-11-20.log`.

Two PostgreSQL 17 and Redis 7 smoke tests used the auth handler with mocked
OAuth responses. Both passed on 15 November and again on 20 November with
BetterAuth 1.7.27. The anonymous conversion test verified visit and ban transfer,
creation of a registered session, and deletion of the anonymous user.
PostgreSQL rejected a second ClassLink owner for the same issuer and subject.
An account under a different provider could use the same provider-local ID.

The linking test signed in through Patreon and explicitly linked a ClassLink
identity with a different email after requesting fresh authentication. Both
providers appeared in the linked account list, and the Civil primary email
and its verification status stayed the same. Sign-out deleted the Civil
session, retained both account records, and returned no provider logout URL.

Both tests passed after applying the app migrations in disposable loopback
containers. The replays and logs, including `postgres-migrate-2026-11-20.log`
and `postgres-link-audit-2026-11-20.log`, are under
`extensions/filter-audit-2026-11-09/classlink-oidc-2026-11-14/issuer-check/`.
Point `DATABASE_URL` at a fresh loopback database named `civiltest` and
`REDIS_URL` at a disposable loopback Redis instance. Apply migrations and
pass the retained `postgres-audit.config.ts` path to `bunx vitest run --config`.

### LaunchPad discovery evidence

On 2026-11-14 the public discovery document and JWKS responded with JSON. Discovery
advertises the authorization code flow, public subjects, RS256 ID tokens, the
`openid profile email` scopes and both `client_secret_post` and
`client_secret_basic` token authentication. The 2023 and 2026 discovery captures
advertise the same issuer and protocol endpoint URLs. A 2023 JWKS capture contains
the same two RSA RS256 key IDs observed in the live JWKS. The archived authorization
URL without parameters returns `invalid_request` for a missing redirect URL. The
archived bare token URL returns a portal-not-found page. That GET does not exercise
the authenticated token POST. An exact Wayback search for the discovery-declared
UserInfo URL returned no captures. The public profile reference documents a bearer
request and a response with `sub`, `email` and `email_verified`.

Sources are the [live discovery](https://launchpad.classlink.com/.well-known/openid-configuration),
[2023 discovery capture](https://web.archive.org/web/20230601005443id_/https://launchpad.classlink.com/.well-known/openid-configuration),
[2026 discovery capture](https://web.archive.org/web/20260301072617id_/https://launchpad.classlink.com/.well-known/openid-configuration),
[2023 JWKS capture](https://web.archive.org/web/20230601034620id_/https://launchpad.classlink.com/oauth2/v2/jwks),
[authorization capture](https://web.archive.org/web/20240602124738id_/https://launchpad.classlink.com/oauth2/v2/auth),
[token capture](https://web.archive.org/web/20240531071019id_/https://launchpad.classlink.com/oauth2/v2/token)
and [archived profile reference](https://web.archive.org/web/20260823024839id_/https://apisandbox.classlink.com/reference/v2myprofiles-2).

The local evidence directory is
`extensions/filter-audit-2026-11-09/classlink-oidc-2026-11-14/`. To repeat the
public requests, fetch the discovery document and its `jwks_uri` without
credentials:

```powershell
curl.exe -fsS https://launchpad.classlink.com/.well-known/openid-configuration -o live-discovery.json
$issuerMetadata = Get-Content -Raw -LiteralPath live-discovery.json | ConvertFrom-Json
curl.exe -fsS $issuerMetadata.jwks_uri -o live-jwks.json
```

The observed discovery documents omit `code_challenge_methods_supported`. Confirm
S256 and nonce binding with a registered client, along with its assigned issuer,
claims, district consent and exact registered callback. The token exchange and
authenticated profile request still need a live registered-client check.

### Issuer and sign-in host checks

Credential-free GETs to `/.well-known/openid-configuration` on 2026-11-14
returned the following results. The requests stopped at the first response.

| Host | Result |
| --- | --- |
| `launchpad.classlink.com` | 200 JSON with issuer `https://launchpad.classlink.com` |
| `login.classlink.com` | 200 HTML login page |
| `auth.classlink.com` | 404 HTML |
| `my.classlink.com` | 302 to LaunchPad discovery |

The 2024 Wayback capture of the `login` discovery URL also contains a login
page. Exact archive searches for `auth` and `my` discovery returned no
captures. ClassLink's public request library uses the LaunchPad authorization
and token URLs in the verified discovery. The archived Partner Portal
release-notes page loaded a support-page shell. The live release notes do
mention a new login address but do not identify a replacement issuer.
[2024 login capture](https://web.archive.org/web/20240902143508id_/https://login.classlink.com/.well-known/openid-configuration)
· [ClassLink request library](https://github.com/classlinkinc/request-libraries/blob/master/classlink-oauth2/nodejs/index.js)
· [Partner Portal release notes](https://help.classlink.com/s/article/pp-release-notes)

An alias redirect still yields the LaunchPad issuer. Civil requires the
discovery issuer to match the configured value before registering the
provider or using its endpoints. Civil also checks the ID token's issuer
before accepting the identity. The issuer is part of the account identity,
so changing it changes the account namespace. The registered client's
assigned issuer and authenticated behavior remain to be verified.
[OIDC discovery validation](https://openid.net/specs/openid-connect-discovery-1_0.html#ProviderConfigurationValidation)

Raw headers, response bodies and Wayback receipts are in
`extensions/filter-audit-2026-11-09/classlink-oidc-2026-11-14/issuer-check/`.

Protocol and implementation references: [Better Auth Generic OAuth](https://better-auth.com/docs/plugins/generic-oauth),
[Better Auth account linking](https://better-auth.com/docs/concepts/users-accounts#account-linking),
[OpenID Connect UserInfo validation](https://openid.net/specs/openid-connect-core-1_0.html#UserInfoResponse),
[ClassLink's published LaunchPad discovery](https://launchpad.classlink.com/.well-known/openid-configuration),
and [ClassLink's official profile response](https://apisandbox.classlink.com/reference/v2myprofiles-2).
