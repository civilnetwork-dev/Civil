---
name: civil-deps-upgrade
description: Upgrade Civil's npm (Bun), Cargo and Zig dependencies to their latest versions and port the code to them. Use when asked to update, bump or upgrade dependencies, packages, crates or Zig packages. Holds the pins that must not be bumped blindly (TanStack router-core, seroval, epoxy, yuku, the exact Solid and Drizzle pins) and the patch-porting steps.
---
# Civil dependency sweep

Four sweeps (Sep to Oct 2026) hit same traps. Work in this order.

## 1. Baseline

- `git status --short`: note owner's uncommitted work. Never revert.
- Copy `package.json` and `bun.lock` to scratchpad as rollback point.
- `caveman-blocks run gate`, so later failures trace to a bump.

## 2. npm packages (Bun)

- `bun outdated` lists candidates. Ignore its "Slow filesystem" lines.
- Pinned exact: `solid-js`, `@solidjs/web`, `@solidjs/meta`, `@solidjs/vite-plugin` (stable since 2.0.3 / 3.0.1, 2026-11-20), `drizzle-orm`, `drizzle-kit` (RCs). Bump with `bun add --exact <pkg>@<ver>` (`bun add -d --exact` for dev dependencies). Move every Solid package together. Read release notes: RCs break APIs.
- vite-plugin 3.0.1 folds module string consts into templates unquoted (`<a href=/>`). happy-dom misread that as self-closing, so `patches/happy-dom@*.patch` fixes it; `tests/happyDomParser.test.ts` guards it. Port that patch on every happy-dom bump.
- `@solidjs/compiler` (native compiler, `@solidjs/vite-plugin` dependency) not in `package.json`: plugin bump keeps its locked RC. Run `bun update @solidjs/compiler` so it matches `solid-js` (2026-11-11: stayed rc.19 under rc.21).
- Before bumping coupled set, read its pins: `npm view <pkg>@<ver> dependencies peerDependencies --json`.
- `overrides` in `package.json`:
  - `@tanstack/router-core` must equal exact router-core version the installed `@tanstack/solid-router` depends on, never newest. `@tanstack/history` follows router-core's own pin. Overriding to newest broke `vite build` with MISSING_EXPORT `isPlainObject` (2026-09-28).
  - `seroval` and `seroval-plugins` must equal exact version `solid-js` pins.
  - `caveman-blocks run dep-pins` checks both, the patched versions, and that `node_modules/@tanstack/router-core/node_modules` does not exist (nested copy = version mismatch).
- epoxy: `@mercuryworkshop/epoxy-transport` bundles epoxy-tls into its `dist/index.mjs` at publish time. Bumping `@mercuryworkshop/epoxy-tls` alone changes nothing served. Bump epoxy-transport.
- Every bump of package in `patchedDependencies` (keyed `name@version`) needs patch ported:
  1. `bun patch <pkg>` to get editable copy in `node_modules`.
  2. Re-apply hunks of old `patches/<name>@<old>.patch` by hand.
  3. `bun patch --commit 'node_modules/<pkg>'`.
  4. Delete old patch file. Check `package.json` points at new one.
  `tests/epoxyTransport.test.ts` guards epoxy patch.
  Epoxy patch also byte-patches bundled WASM: hyper's HTTP/2 `max_header_list_size` default (16 KB, one `i64.const` holding 100 and 16384 in `EpoxyClient::new`) raised to 65535. Any epoxy-tls rebuild moves it; `tests/epoxyHeaderLimit.test.ts` fails until `raiseHeaderListSize`'s byte pattern matches again (find it with wabt `wasm2wat` on the base64 WASM in `dist/index.mjs`). bare-server-node patch passes `maxHeaderSize` (256 KB) to its requests (`tests/bareServer.test.ts`). Check both: `proxy-e2e --url https://www.youtube.com/ --transports epoxy@2,epoxy,bare` (YouTube sends about 20 KB of headers).
- After installing, run `bun pm untrusted`. New postinstall script needs owner's decision before going in `trustedDependencies`.
- Scramjet = owner's fork `civilnetwork-dev/ScramJet-yuku` (clone at `../ScramJet-yuku`), pinned to a release tarball URL. Bump: `bun pm pack --destination <scratchpad>` in the fork (prepack builds Zig wasm, bundles, types), owner uploads `.tgz` to a fork release (fork CI never ran: Actions off on forks), repin URL, `bun install`. Each pack bakes its build date, so a re-upload under the same tag changes sha512: regenerate `bun.lock`. Then `proxy-e2e` block on a running server and `iwa-e2e` after `bun run build:iwa`.
- Rename traps (2026-11-28): the build folds `"scramjet-attr-".length` into `14`, so a shorter attribute name cut whole mirror names (page-visible innerHTML showed `="#"`); and `/\$scramjet\$rewrite/` also hit the `rewritefn` helper, turning it into the invalid `rt-rewrite`. Anchor patterns, keep prefix lengths; `misc/runtimeScripts.test.ts` guards both. Also: the old `/_runtime/engine.wasm` went out with Last-Modified alone, so returning browsers kept the upstream WASM under the fork's engine (`Import #0 "wbg": module is not an object or function`). Every `/_runtime/*` response is `no-cache` + ETag now (test guards it). `proxy-e2e` and `iwa-e2e` start fresh profiles and can't catch a stale cache.
- Scramjet bump: `misc/runtimeScripts.test.ts` fails on any new engine-named identifier. Extend rename table in `misc/runtimeScripts.ts`, then load proxied page in real browser (live probe in civil-filter-research skill). Never leave upstream name in served bytes.

## 3. Cargo (`misc/wisp/native`)

- `cargo update --manifest-path misc/wisp/native/Cargo.toml`. For major bump, edit `Cargo.toml` first, then update.
- Rebuild addon with `bun run build:wisp-native`. `.node` file gitignored.

## 4. Zig (`misc/obfuscatti`)

- `zig-pkg/` is a cache Zig never re-verifies. A hand-edited copy there survives refetches and breaks builds (2026-11-20: napi-zig copy patched for an old Zig failed on 0.17.0). Build error inside `zig-pkg/`: move that folder away, let `zig build` fetch it again.
- Dependencies live in each `build.zig.zon`. Find newest tag with `git ls-remote --tags <repo>`, then `zig fetch --save <url>`.
- yuku is 0.28.1 since 2026-11-20 (0.24.1 to 0.28.1 needed no code change; 0.20 to 0.22 had renamed traverser, semantic, comments and codegen APIs, so read Zig notes in release notes before each bump). Obfuscatti must keep byte-for-byte JSDefender 2.12.0 parity afterwards: `caveman-blocks run zig-test --step test-jsdefender`.
- Toolchain pinned to stable Zig 0.17.0 (see civil-obfuscatti skill). 0.17.0-dev build fails to compile yuku. Zig 0.17.1 stable exists (2026-11); not adopted yet.

## 5. Verify

- `caveman-blocks run gate`.
- `bun run build` must pass: catches MISSING_EXPORT errors `tsc` misses. Then `bun run build:configs`.
- `caveman-blocks run dep-pins` returns `"ok": true`.
- Smoke-test UI (civil-ui-verify skill). One-time "multiple instances of Solid" warning right after lockfile change is dependency re-optimization reload, not real duplicate.

## 6. Report

List bumped majors, each held-back package with reason, each ported patch. Commit only when asked, with `/ship`.
