# Development workflow

English | [中文](/docs/development.zh.md)

This document answers: how to build, type-check and run tests locally; what each of the six test files fakes; which files to change and in what order when adding a configuration option, some copy, a panel control or a desktop backend; and what to check before releasing. It assumes you have already read the module boundaries in `docs/modules.md`.

## 1. Environment and commands

Requires Node ≥ 22 (`engines.node` in `package.json`) and pnpm. The tests do not depend on a real desktop, but `plugin.test.js` spawns real local commands to prove the argv and logging wiring.

| Command | Purpose |
| --- | --- |
| `pnpm install` | Installs the only development dependency (TypeScript and `@types/node`) |
| `pnpm run build` | `tsc -p tsconfig.json && tsc -p tsconfig.client.json` → `dist/` (the Host plus a single-file client) |
| `pnpm run typecheck` | The same compilation with `--noEmit`, writing no `dist/` |
| `pnpm test` | Runs `build` first, then `node --test test/`; currently **all 223 pass** |
| `node --test test/` | Runs the tests directly when `dist/` is already built (`platform.test.js` imports `src/*.ts` directly) |
| `pnpm run sounds` / `pnpm run icons` | Regenerates the sound/icon assets with `python3 tools/make-*.py` |
| `pnpm pack --dry-run --json` | Packing self-check that writes no tarball; runs the `prepack` build first |

`test/platform.test.js` uses a direct `import ../src/platform/*.ts` and relies on Node's type stripping; before Node 22.18 this needs an explicit `--experimental-strip-types`, while Node 26 on this machine enables it by default.

## 2. Test strategy

| File | Cases | What it tests | How DSH / the desktop is faked |
| --- | --- | --- | --- |
| `plugin.test.js` | 68 | Host end to end: turns, plan A, presence, live configuration, Feishu wiring, settings-page policy, lifecycle | A fake Cordis `ctx` (recording listeners/disposers); a real spawn of `true` as the notifier/player; `liveRef` standing in for volatile; an async generator faking `sessionStatus`; fake `settings`/`clientModules`/`Connector` |
| `client.test.js` | 42 | The heartbeat store, the per-second mark, the four panel groups, settings writes, connector gating, teardown | Fake `window`/`document`/`__ModuleLoader__`; fake `Date.now`/`setInterval`; a fake React render tree; three `settings` modes; a fake `connectorAccounts` stream |
| `platform.test.js` | 39 | Pure macOS/Windows argv and script construction, real spawn paths, DND, dispose | `mkdtempSync` writes a `/bin/sh` fake executable; `createDarwinBackend({ osascript, defaults, afplay })` points at it; never touches the real desktop |
| `connector.test.js` | 24 | Feishu CLI discovery, `auth status` parsing, argv, text truncation, probe caching/concurrency, send failures, dispose | Injects `run`/`resolveCli`/`cli`; fakes an `@larksuite/cli` package and a fake CLI in a temporary directory |
| `notify.test.js` | 30 | Pure functions: `resolveOptions`, volatile dereferencing, text, the plan/two slots, assets, DND output, `LEVELS`, guidance | No I/O; scans `icons/` and `sounds/` in the real package directory |
| `i18n.test.js` | 19 | Language normalization, precedence, the two copies, preference probe order, the 1-second cache | Fake `clientModules`/`settings` objects; DSH is not needed |

**How DSH is faked**: the `ctx` in `plugin.test.js` implements `effect`/`on`/`get`/`inject`/`tools`/`agents`/`systemPrompt`; `inject(['settings'], cb)` does not call `cb` when the service is missing, matching Cordis's "child stays pending". `activate(ctx, config, { connector })` lets a test replace the Feishu channel, while everything else (options, presence, turn, delivery) keeps the real Host wiring.

**Smoke testing real schemastery / Cordis**: the repository tests do **not** load the real Cordis, and no plugin is registered with real schemastery. `Config` resolves DSH's `@deepseek-ai/schemastery` through `process.argv[1]`, which does not resolve under a bare `node --test`, so `Config === undefined` and the schema assertions in `test/notify.test.js` are wrapped in `if (Config !== undefined)`; the form exists only in a real DSH. To smoke test the real environment, build and then install the directory into a profile, reload the plugin, open the detail page to look at the four control groups and the `debugPresence` indicator, and set a `debugLog` to watch the `locale`/`sent` lines.

## 3. Steps for adding things

### Adding a configuration option

| File | Action |
| --- | --- |
| `src/config.ts` | Add the field to `Options`; add the default to `DEFAULTS`; for panel editability add a same-named field to `Config` and attach `.volatile()`, with a clear description |
| Consumer module | Use `options.current().<field>` rather than a variable captured at apply time; take an `activation` snapshot only for activation semantics |
| `src/client.ts` | Volatile and panel-exposed: numeric settings go into `SLIDERS`, boolean ones into `NOTIFICATION_FIELDS`, text ones are rendered separately; add to both `FALLBACKS` and `UI_TEXT` |
| `test/notify.test.js` | Default value, resolution and volatile reference assertions |
| `test/plugin.test.js` | An end-to-end assertion that the change applies to the next notification |
| `test/client.test.js` | Control presence, value writes, disabled conditions |
| `docs/configuration.md` | Add a row to the 37-setting table; keep the volatile/panel counts in sync |

### Adding a piece of copy

| Location | Action |
| --- | --- |
| Sentences the Host writes itself | `src/i18n.ts`: add the field to `LocalizedNotificationText`, write zh/en in `TEXT`, add the pick in `textFor`; call sites use `text.<field>` |
| Panel copy and hints | `src/client.ts`: add the field to `UiCopy`, one entry each in `UI_TEXT.zh`/`.en`; keep the control label/description in sync |
| Model-visible text | `NOTIFY_GUIDANCE`, `DECISION_REMINDER` or the tool description in `src/tool.ts`; tests assert the key sentences by regex |
| Tests | `i18n.test.js` asserts once per language; client copy is asserted across a language switch |

`locale/zh.json` and `locale/en.json` hold only the plugin's title/description in the DSH plugin list, not runtime notification copy.

### Adding a panel control

1. The field must already be `.volatile()` in `Config`; otherwise the browser boot does not receive it and the panel schema does not have it either.
2. `src/client.ts`: numbers go into `SLIDERS` (field/unit/min/max/step), switches into `NOTIFICATION_FIELDS`, and text inputs follow `feishuTarget` (a `typed` draft plus commit on blur/Enter).
3. Add the fallback value to `FALLBACKS`; if the control has its own availability condition, extend `enabled()` or add dedicated gating (see `connectorUsable`).
4. The panel walks every field of `config` and subscribes to its `subscribe`, so a new field needs no manual subscription.
5. Tests: rendering/writing/disabling/conflicts in `client.test.js`, and the live Host effect in `plugin.test.js`.

### Adding a desktop backend

| Step | File |
| --- | --- |
| 1 | `src/platform/types.ts`: add a member to `PlatformId`; extend `BackendOptions` when new parameters are needed |
| 2 | `src/platform/<id>.ts`: `createXBackend` implements `DesktopBackend`, exported as a pure constructor; reuse `run`/`killAll` |
| 3 | `src/platform/index.ts`: export it and add a `case` to `createBackend` (an unknown platform still falls back to Linux) |
| 4 | `src/cues.ts`: decide `cueFormat` and the `.wav` sibling file; `src/icons.ts`: ignore `icon` when custom icons are unsupported |
| 5 | `package.json`: add the platform name to `dsh.bundle.platforms`; add a fake-executable test to `test/platform.test.js` |
| 6 | The platform column of `docs/platform.md` + `docs/configuration.md` |

See section 7 of `docs/platform.md` for details.

### Adding a connector channel (following Feishu)

1. `src/types.ts` already defines `Connector`/`DisposableConnector`; a new channel implements `send(text, target)` and `dispose()`.
2. `src/connectors/<name>.ts`: discover the transport, probe the account, build argv/requests; `record` only writes `connector-*` logs and never rejects.
3. `src/config.ts` gets two volatile fields (the switch plus the receiver), and `sendViaConnector` in `src/delivery.ts` reads the configuration fresh the way `feishuSend` does.
4. `src/client.ts` gets the group and the account-stream gating (see `connectorAccounts`); on an older DSH missing the field/namespace the whole group is disabled.
5. `test/connector.test.js` gets injected tests; `plugin.test.js` gets wiring assertions with a fake `Connector`.

### Renaming the package

**Four** places in the code must be kept in sync:

1. `name` in `package.json`;
2. `export const name` in `src/index.ts`;
3. the `id` and `name` of the inserted row in `cordis.patch.yml`;
4. the `PACKAGE` constant and `window.__ModuleLoader__.load({ id })` in `src/client.ts`.

Changing the titles in the README/`docs/*` and the npm keywords at the same time is also recommended; a row in an old profile that carries the old package name must be migrated by hand.

## 4. Release

- **`dist/` is not in git**: build output ships only with the npm package. A profile installed by symlink from this repository must run `pnpm run build` first; both `prepack` and `prepublishOnly` rebuild before packing/publishing.
- `pnpm pack --dry-run --json` currently reports **84 files**: 41 in `dist/` (`client.js`, the `.js`/`.d.ts` of each Host module, `platform/*`, `connectors/*`) plus 43 non-dist files (`LICENSE`, `package.json`, `index.js`, `cordis.patch.yml`, `README.md` with its `.zh.md` and `.i18n.yaml` siblings, `icon.svg`, 18 `docs/*` files — six guides, each shipped as `.md`, `.zh.md` and `.i18n.yaml` —, 2 `locale/*.json`, 3 `icons/*.png`, 10 `sounds/*`, 2 `tools/*.py`). The number changes when a source file or a document is added, so re-check it before releasing.
- Publish with `pnpm publish` (run `pnpm login` first the first time); to look at the artifact first, use `pnpm pack --pack-destination /tmp`.
- `engines.dsh: ^0.2.0` is checked by DSH's `plugin-compatibility.ts` with `semver.satisfies(runtime, range, { includePrerelease: true })`; the current `0.2.3-alpha.3` therefore passes, while ordinary semver rules (without prerelease) would judge it unsatisfied. Think through whether prereleases must be supported before changing this range.
- `engines.node >= 22`; `dsh.bundle.platforms` decides which platforms this bundle may be installed on; `dsh.client.platform = web` decides that the browser half loads.

## 5. Common pitfalls

- **`.ts`-suffixed imports**: `tsconfig.json` uses `module: NodeNext` + `rewriteRelativeImportExtensions`, so only `./turn.ts` in source is legal; after compilation tsc rewrites it to `.js`. Do not change it to a suffix-less or `.js` import.
- **The client half cannot use import/export/JSX**: `src/client.ts` is a static script, and using import/export makes it fail to load; components can only use `React.createElement`. `types: []` in `tsconfig.client.json` also means do not depend on Node types.
- **`process.argv[1]` resolves schemastery**: `config.ts` uses `createRequire(process.argv[1] ?? import.meta.url)` to find `@deepseek-ai/schemastery` on DSH's install path; under bare Node it is absent, so `Config` being `undefined` is expected, not a build error.
- **Changing `src/**` without rebuilding**: a profile runs `dist/`; `pnpm test` builds first, and manual verification must build first too, or you are running the old output.
- **Platform tests rely on type stripping**: below Node 22.18 this needs `--experimental-strip-types`; a Node that is too old fails with a syntax error outright.
- **Connector tests must not touch the real `lark-cli`**: inject `run`/`resolveCli`/`cli`; otherwise the tests depend on what is installed and signed in on the development machine.
- **`Config` exists only inside DSH**: schema assertions must carry `if (Config !== undefined)`; do not treat `Config === undefined` under bare Node as a regression.
- **Renaming the package is not just `package.json`**: see the four places in the previous section; the client's `PACKAGE` also decides detail-page subject matching, and missing it keeps the panel from appearing.

Previous: `docs/configuration.md`; for the overview, read `docs/architecture.md`.
