# The browser half

English | [中文](/docs/client.zh.md)

This document answers: how the browser half's source is split between `src/client/core/` and `src/client/ui/`, how the build concatenates it into the single `dist/client.js` static script, how it registers through the DSH module loader, what the presence store's contract is, how the detail page's five control groups read and write settings, how connector-group gating works, and what it degrades to when there is no settings service. For the Host-side decisions see `docs/architecture.md` and `docs/modules.md`.

## 1. Source layout and the single-file build

`package.json` declares `dsh.client = { platform: 'web', immediately: true }`, and `exports['./client']` points at `dist/client.js`. The browser module loader loads this file as a static script, and the conventions are:

- **Source is split; the build emits one script.** `tsconfig.client.json` compiles `src/client.ts` plus `src/client/**/*.ts` with `module: ESNext`, `lib: DOM`, `types: []` and `strict: true`; `tsconfig.json` excludes `src/client/**` so the Host build never sees these modules. `scripts/build-client-bundle.mjs` concatenates the compiled modules in dependency order, strips their top-level `import`/`export` (type-only imports are already erased), injects the generic `localizeText`/`resolveLocale` runtime from `dist/i18n.js`, writes the single `dist/client.js`, and removes the `dist/client/` intermediates. The build rejects any remaining top-level import/export or duplicate top-level name, so the final file is still a classic script with no runtime import/export and no JSX. `pnpm run build` runs the two tsc passes and then that script.
- **Source layout.** `src/client.ts` is the entry (`window.__ModuleLoader__.load`, `apply`, the heartbeat listeners, the panel subscriptions and the slot registration). `src/client/core/` holds `constants`, `types`, `helpers`, `connectors`, `presence`, `panel-model` (snapshot, sliders, fallbacks and unit conversions) and `panel` (the settings store and connector account stream). `src/client/ui/` holds `copy`, `styles`, `controls` (shared rows, switches and the slider), `section` (the orchestrator) and `sections/{settings,connectors,notifications,dnd,developer}`. The `Window` augmentation lives in `core/types.ts`.
- The module body calls `window.__ModuleLoader__.load` immediately when it runs:

```js
window.__ModuleLoader__.load({
  id: 'dsh-attentive',
  factory(require) {
    const React = require('react')
    // ...
    return { inject, apply, internals }
  },
})
```

- `id` is the package name (`PACKAGE = 'dsh-attentive'`) and also the entry name in the module table; `factory(require)` asks the module table only for `react`, and every component is built with `React.createElement`.
- The returned object has three members: `inject`, `apply(ctx, config?)` and the test-only `internals: { resolveLocale, createPresenceStore, UI_TEXT, uiText }`. A static module has no exports, so `internals` is the only entry point through which unit tests reach the pure functions; `UI_TEXT` there is the panel table `src/client/ui/copy.ts` owns.
- `inject` is `['remote', 'remote.sessionStatus', 'sessions', 'slots', 'locale']`. `remote.settings` is **not here**: it is an optional dependency, probed through `ctx.get('remote.settings')` or `ctx.remote.settings`, and its absence only disables the panel; the heartbeat carries on as usual.
- `config` is the browser config DSH syncs over: a Proxy whose every top-level **volatile** field returns a `SyncedConfigRef` on demand (with `get`/`getSnapshot`/`subscribe`); when the Host pushes a new value it updates in place and notifies the subscribers. Non-volatile fields do not appear here.
- The bundle is evaluated once at page load; a test must install `window`/`document` first and then dynamically import `dist/client.js`.

## 2. The presence store contract

`createPresenceStore({ holdMs, report })` is an external store for `useSyncExternalStore`:

| Member | Signature | Behavior |
| --- | --- | --- |
| `getSnapshot` | `() => PresenceSnapshot` | Returns a stable object; a new object only on publish |
| `subscribe` | `(listener) => () => void` | Adds and removes listeners; returns a disposer |
| `touch` | `() => void` | Updates only `lastActivityAt` and does not notify; the next `beat()` publishes |
| `wake` | `() => void` | Re-reads visible/focused; when both are true it sets `lastActivityAt` to now; publishes immediately |
| `beat` | `() => void` | Computes the current snapshot; while watching it calls `report()` first, then adds to `beats`/`lastBeatAt` and publishes |
| `dispose` | `() => void` | Clears the listeners; the caller cleans up the timer and the DOM listeners |

Snapshot fields:

| Field | Meaning |
| --- | --- |
| `watching` | `visible && focused && now - lastActivityAt <= holdMs`, exactly the same condition as the heartbeat reporting condition |
| `visible` | `document.visibilityState === 'visible'` |
| `focused` | `document.hasFocus()`; false when the function is absent |
| `lastActivityAt` | the clock reading of the last interaction (or wake) |
| `holdMs` | the `activityHoldMs` read at this beat; a config change becomes visible on the next beat |
| `beats` | the number of reports accumulated in this activation (one per beat while watching) |
| `lastBeatAt` | the clock reading of the last report |
| `now` | the clock reading of this snapshot |

Key points:

- `document.hasFocus()` is read fresh in every `compute` and never cached; after switching to another window, even if the document still holds focus, the `visible/focused` combination stops the heartbeat.
- `holdMs` comes from the `config.activityHoldMs` ref, and falls back to `6000` when it cannot be read or is not a number; that is why dragging "leave interval" on the detail page needs no page reload.
- `touch()` deliberately does not publish: `pointermove` can arrive dozens of times a second, so publishing is left to the next beat.
- An error thrown by `report()` inside `beat()` is swallowed, and `beats` still increments; when `report()` cannot find a main-view Session it does nothing, but the count still increases.
- `dispose()` only disconnects the subscribers and does not touch `setInterval` or the event listeners — the effect in `apply` owns them.

## 3. Heartbeat and activity gating

The first `ctx.effect` in `apply` owns the timer and the DOM events:

- `const BEAT_MS = 1000`, `setInterval(() => presence.beat(), BEAT_MS)`; the Host's default `presenceWindowMs` of 1500 ms is exactly the margin left for a 1-second heartbeat.
- The event list (one to one with the code):

| Event | target | Options | Action |
| --- | --- | --- | --- |
| `pointermove` | `window` | `{ passive: true }` | `touch` |
| `pointerdown` | `window` | `{ passive: true }` | `touch` |
| `wheel` | `window` | `{ passive: true }` | `touch` |
| `keydown` | `window` | `{ passive: true }` | `touch` |
| `touchstart` | `window` | `{ passive: true }` | `touch` |
| `scroll` | `window` | `{ passive: true, capture: true }` | `touch` (capture, so scrolling inside a scroll container is seen too) |
| `focus` | `window` | default | `wake` |
| `visibilitychange` | `document` | default | `wake` |

- The cleanup function removes the listeners with the same `(type, listener, options)`, then calls `clearInterval`, and finally `presence.dispose()`; `capture` must match or the listener cannot be removed.
- What each beat reports is the Session the main view retains: walk `ctx.sessions.list.getSnapshot().byId` and take the first row with `retainedBy.mainView > 0`; when there is none it only counts and does not report.
- The report calls `ctx.remote.sessionStatus.mark(id, { type: 'acknowledge', throughTurn: 2147483647 })`, and a rejected Promise is swallowed by `.catch(() => {})`. `throughTurn` uses `INT32_MAX` to mean "up to the latest"; the Host clamps it to that Session's `completedTurn`, and `acknowledge` does not clear a manual unread mark.
- Once the page is hidden or unfocused there are no more `watching` beats, and the Host judges a leave after `presenceWindowMs` expires; when the user merely stops interacting, the client stops beating once `activityHoldMs` expires, and the Host likewise judges a leave after one window.

## 4. The detail page panel

The panel registers at `plugins.detail.section`:

```js
ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
  name: 'plugins.detail.section',
  id: 'dsh-attentive:settings',
  order: 40,
  label: () => uiText(uiLocale()).settingsTitle,
}, Section))
```

- `subject` is passed in by the page; `Section` renders only when `subject.pkg?.name === 'dsh-attentive'`, and returns `null` for another plugin's page. Both the bundle page and the row page hit it (both carry `pkg`), and `subject.kind` is not restricted.
- The component reads the whole `PanelSnapshot` with `React.useSyncExternalStore(panel.subscribe, panel.getSnapshot)`; only on the first render into this plugin's page does `panel.begin()` start `describe()` (nobody else pays one serialization cost for this page).
- Five section groups, in a fixed order:

| Section | Fields | Controls |
| --- | --- | --- |
| Settings | `language` | three-segment buttons `auto`/`zh`/`en` |
| Settings | `activityHoldMs`, `presenceWindowMs` | two range sliders, showing seconds each |
| Settings | `volume` | a percentage slider; the speaker button on its right toggles `soundEnabled`, and the slider is disabled while muted |
| Connectors | `feishuSend`, `feishuTarget` | the Feishu reminder switch; the recipient input appears only when the switch is on and the connector is usable |
| Notifications | `notifyOnCompleted`, `notifyOnError`, `notifyOnAttention`, `notifyOnAborted`, `suppressWhileChildrenRun` | five switches, in array order |
| During Do Not Disturb | `dndNotifyCompleted`, `dndNotifyBlocked`, `dndNotifyError` | three switches, in array order |
| Developer | `debugPresence` | switch; the live status line below renders only after it is on |

- Dragging a slider changes only the local `drag` snapshot and the reading follows; only the native `change` (release) calls `commit` and converts back to the stored value by unit. React's `onChange` for a range runs on the `input` stream and **must not** be used to write, or every pixel dragged sends one Remote write; so the native listener is attached through a ref.
- The volume row's speaker button is a toggle (`aria-pressed` reflects `soundEnabled`): it writes `soundEnabled` directly, and while the field is false the slider is disabled so the level cannot move by accident. An older schema without the field leaves the button disabled and the slider in its previous, always-available state.
- `uiFromStored` converts milliseconds to seconds (or 0..1 to a percentage), and `storedFromUi` converts back; the `presenceWindowMs` track defaults to 1–10 seconds, but the row widens its own `max` to the current value, so an existing 30 seconds is shown truthfully (see `docs/configuration.md` for the explanation of the schema upper bound).
- A switch's `checked` is parsed leniently by `asChecked` (boolean, `'true'`/`'on'`/`'1'`, the number `1`); the selected value of the language segmented buttons comes from `panel.display('language')`.
- A field is enabled when `status === 'ready' && writable && fields` contains that key; otherwise the control is `disabled`, and a switch additionally carries `title="这个 profile 里改不了这个字段"`. When a write fails, the row shows `没保存成功：<reason>` below it.
- The debug indicator appears only when `debugPresence` is true: an eye icon + `正在看/没在看` + the seconds since the last interaction or the reason it is hidden + the report count. It reads the same presence snapshot as the heartbeat; what the Host receives is the `mark` under the same judgment, and with no main-view Session it only displays and does not report.
- Every interactive control carries `data-notify-field`, a row carries `data-notify-row`, a section carries `data-notify-section`, the language buttons carry `data-notify-choice` and the indicator carries `data-notify-presence`; tests locate by these attributes and do not depend on the copy.
- The UI language is decided by the injected `resolveLocale({ override: panel.display('language'), preference: ctx.locale.getLocale()?.active })`: the plugin's own `language` setting wins, otherwise it follows the DSH interface; only the primary tag `zh` is Chinese and everything else is English. Both `ctx.locale.subscribe` and the config ref subscriptions trigger `panel.bump()` to redraw.

## 5. The settings write protocol

The panel's only write path is `ctx.remote.settings`:

1. **Discover the service**: `settingsRemoteOf(ctx)` looks at `ctx.get('remote.settings')` first, then at `ctx.remote.settings`; with neither, `status = 'unavailable'`, every control is disabled and shows "这个 profile 没有启用设置服务，改不了", and the heartbeat is unaffected.
2. **Read the namespace**: `begin()` calls `describe()` once; `unwrap` accepts three shapes at the same time — a bare value, `{ ok: true, value }` and `{ ok: false, error }` — and throws an Error carrying `code` on failure.
3. **Pick this plugin's row**: it first looks for the namespace in the schema that has both `debugPresence` and `activityHoldMs`, and otherwise falls back to the row whose `ns` ends with `dsh-attentive`. The matched `ns`, `revision`, `schema`, `value` and `answer.writable !== false` enter the snapshot together. Schema parsing supports the `{ uid, refs }` wrapper and the flat `{ dict }` / `{ properties }` shapes, and field defaults come from `meta.default`.
4. **Write**: `write(field, value)` requires `status === 'ready'`, writability and a non-empty `ns`; it writes optimistically into `pending[field]` first, then calls `update(ns, { [field]: value }, revision)`. On success it uses the namespace view in the answer to `confirm`: it updates `revision`, merges `value`, writes the field just written, and clears `pending/drag/errors`.
5. **Conflict retry**: when the error code is `settings/conflict` or `settings-conflict`, or the message matches `/settings?[-_/]?conflict/i`, it re-reads silently with `load(true)` to get a new revision, and then **retries exactly once**; a second failure takes the ordinary failure path. The silent re-read keeps the current control state so the panel does not flash all-disabled.
6. **Degrade**: any other error writes the message into `errors[field]`, shown below the row; the value still shows the optimistic value in `pending` until a refresh or the next read. No `remote.settings`, no namespace found and a `describe` throw all count as `unavailable`; when `answer.writable === false` the status stays `ready` but every field is unwritable. Both cases show the same interface hint: the top says "这个 profile 没有启用设置服务，改不了", which is not shown during the first read, so a false sentence never flashes.

`panel.display(field)` has a fixed priority: `pending` → the browser config ref (`config[field].get()`, the latest value the Host pushed) → the `value` returned by `describe` → the schema default → the file's `FALLBACKS`. This explains why a change shows immediately without a reload: after a successful write the Host pushes the new value back through the config ref, and `display` reads the ref directly instead of waiting for the next `describe`.

Only the 16 fields declared `.volatile()` in the Host's `Config` are writable; the `describe` schema is exactly the projection of those 16 fields. `enabled`, `command`, `icon*`, `debugLog` and the rest are not in the panel, and changing them requires reloading the plugin (see `docs/configuration.md`).

## 6. Connector group gating

The connector group's **account state** does not read settings; it reads DSH's connector account stream (the switch and the recipient are still settings fields). The namespace is likewise treated as an optional dependency: `connectorAccountsRemoteOf(ctx)` looks at `ctx.get('remote.connectorAccounts')` first, then at `ctx.remote.connectorAccounts`; with neither, the whole group shows `no-connectors` and the controls are disabled.

| State | Source |
| --- | --- |
| `loading` | the initial value, probing has not started |
| `no-connectors` | this DSH has no `connectorAccounts` namespace |
| `not-installed` | the account stream has frames, but the list has no Feishu entry |
| `checking` | subscribed, waiting for the first frame; or the entry's `display.phase` is `checking`/`connecting` |
| `connected` | the entry's `display.phase === 'connected'` |
| `disconnected` | any other phase, the stream ending normally, the stream throwing, or no first frame within 5 seconds |
| `unsupported` | the settings schema has no `feishuSend`/`feishuTarget` (an older Host cannot store these two fields) |

Flow:

- `Section` calls `panel.begin()` when it first mounts on this document's page; `begin()` calls `startConnectors()` on the first mount and does not probe again within the same mount; on unmount `panel.end()` stops the stream, and the next mount probes again (this is the retry path after a failure or timeout).
- `remote.watch(controller.signal)` is an `AsyncIterable`; every frame calls `adoptAccounts(view)`, which finds the entry by `packageName === '@deepseek-ai/dsh-feishu'` or a `key` containing `feishu`, and reads `display.phase` and the localized copy.
- `CONNECTOR_FIRST_FRAME_MS = 5000`: when no first frame arrives within 5 seconds, the state becomes `disconnected` and `controller.abort()` fires, so an unresponsive stream cannot leave the switch stuck forever.
- A stream that ends or throws only lands on `disconnected` and never bubbles; `stop()` is idempotent, and the `AbortController` aborts on unmount.
- The switch can move when the schema has both fields, both fields are writable in settings, and the state is `connected`. Otherwise the switch is `disabled` and the subtitle shows the matching hint (`feishuNoConnectors`/`feishuNotInstalled`/`feishuChecking`/`feishuDisconnected`/`feishuUnsupported`).
- The recipient input appears only when `connectorUsable && feishuSend` is already on; typing only changes the `typed` draft, and only blur or Enter calls `commitText` to write, so there is no one Remote call per keystroke.
- The account name is extracted from the entry's `display.status`/`display.detail` with "已登录为 …"/"Signed in as …", and when extraction fails it shows "当前登录账号".

## 7. `PanelSnapshot` at a glance

The component reads only this snapshot, and all fields are published in the same object, avoiding tearing between several `useState`s:

| Field | Meaning |
| --- | --- |
| `status` | `loading` / `ready` / `unavailable` |
| `error` | why the first read failed; `null` on success |
| `writable` | whether the profile accepts writes (`describe`'s `writable !== false`) |
| `ns` | the namespace id of this plugin's settings row, reused once found |
| `revision` | the concurrency revision the next `update` must carry |
| `fields` | the namespace schema's field table (`debugPresence`, `activityHoldMs` and so on), which decides which controls are writable |
| `value` | the stored value returned by `describe` |
| `pending` | optimistic values already sent but not yet confirmed, highest priority |
| `drag` | slider positions mid-drag (display units), cleared after release commits |
| `errors` | why the most recent write failed, per field |
| `typed` | the text input's draft (`feishuTarget`), cleared after commit |
| `connectors` | `{ state, account }`: the Feishu account gating state and the last account entry |
| `presence` | the latest heartbeat snapshot, which the developer indicator reads |

The order of one open/write is: `Section` renders for the first time with a matching subject → `useEffect` calls `begin()` → `loading` → `describe()` returns and `pickNamespace` runs → `ready` + `fields/value/revision` → `display()` renders the controls → the user changes something → `write()` writes `pending` first and then `update()` → `confirm`, or a conflict re-read once, or `reject` → a config ref push triggers the subscription callback → `panel.bump()` redraws.

## 8. Failure modes and tests

- **No settings service**: `status = 'unavailable'`, the five section groups still render (switches/sliders/text box disabled, the connector group shows its own hint or stays disabled), and the heartbeat and developer indicator keep working; the "完全没有设置服务时，心跳仍然照常上报" case in `test/client.test.js` pins this.
- **Namespace not found or `describe` fails**: `status = 'unavailable'`, and only the hint copy changes; when `writable === false`, `status = 'ready'` but every field is disabled. Neither case throws outside the page.
- **Write failure/conflict**: a conflict retries only once, and after a failure the optimistic value stays with the reason shown below the row; a failed Remote call never bubbles up as an unhandled rejection.
- **Connector stream unavailable/timed out/empty**: these land on `no-connectors`/`disconnected`/`not-installed`, the switch stays disabled, and the hint line says what to do next; the 5-second first-frame timeout aborts the current stream, and the next mount retries, so there is no infinite wait.
- **Older Host without these two fields**: when the schema lacks `feishuSend`/`feishuTarget` the whole group is marked `unsupported` ("当前版本不支持") and never tries to write a field that does not exist.
- **Subscription leaks**: the two `ctx.effect`s clean up the timer/listeners and the config/locale subscriptions respectively; after the component unmounts, the fake React's subscription table must be empty.
- **Load failure**: the module body calls `window.__ModuleLoader__` at load time, so a missing `window` throws during import; if `factory` cannot get React from `require('react')` it throws during activation. Both are environment problems, not runtime degradation points.
- **Known limitations**: the panel copy (`UI_TEXT`) and its `UiCopy` shape live in `src/client/ui/copy.ts`; the table compiles into `dist/client.js` and does not come from `locale/*.json`, so changing the copy means changing the `zh`/`en` pair in `src/client/ui/copy.ts` and rebuilding. The build injects only the generic `localizeText`/`resolveLocale` runtime from the Host. Rows with slots are plain `{name}`/`{seconds}` templates that the client fills through its `format` helper, not formatter functions. The client handles only volatile fields, and non-volatile fields are never writable from the panel. The `value` read by `describe` may be stale because another page changed it, but `display` prefers the pushed config ref, so what it shows is still current.

The tests are concentrated in `test/client.test.js` (44 items): `createPage` fakes `window/document/__ModuleLoader__/Date.now/setInterval`, `createReactHarness` renders a tree with a fake React and records effects/subscriptions, the `settings` parameter has the three modes `'remote'`, `'get'` and `'absent'`, `connectorAccounts` can inject an account stream, absence or a timeout, and `OWN_SUBJECT` is fixed to `{ kind: 'bundle', pkg: { name: 'dsh-attentive' } }`. The assertions cover gating events, the per-second mark, the heartbeat without settings, the five control groups, language switching, write revision/conflict retry/failure degradation, connector gating and teardown.

| Test group | Behavior pinned |
| --- | --- |
| heartbeat | mark only when visible/focused/active all hold; hold expiry stops the mark; the hold value is read fresh every beat; no mark without a main-view Session; the mark payload is acknowledge |
| listeners | the eight events' target/type/passive/capture match the code; the cleanup function removes the timer and every listener |
| panel subject | another plugin's subject returns `null`; a detail page that was never opened does not `describe` |
| panel controls | the five section groups' titles and language switching; all 16 fields have a matching control (the recipient input appears per gating); a slider only drags without writing and converts to milliseconds on release; an existing value beyond the track is shown truthfully |
| settings write | switch/language segment writes carry the revision; a conflict re-describes and retries once; the returned new revision serves the next write; a namespace exposed through `ctx.get` is writable too |
| settings absent | with no settings service the controls are disabled with a hint and the heartbeat carries on; a missing namespace degrades the same way; only volatile fields are writable |
| connector gate | no `connectorAccounts` → `no-connectors`; a stream without a Feishu entry → `not-installed`; only `connected` lets the switch move; `checking`/`disconnected`/the 5-second timeout/a stream throw each have their own hint; a schema missing the fields → `unsupported`; unmount aborts the account stream |
| store contract | `getSnapshot` is stable, subscriptions can be disposed, and the semantics of touch/wake/beat and the snapshot fields |

Next: `docs/configuration.md` is the reference for the 39 configuration items and common combinations.
