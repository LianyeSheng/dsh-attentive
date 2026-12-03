# Module technical design

English | [中文](/docs/modules.zh.md)

This file answers four questions module by module: what it is responsible for, what it exposes, which invariants must always hold, how it fails, and which tests pin these behaviors down. Read the overview in `docs/architecture.md` first, then read the code in this order: `config.ts` → `turn.ts` → `delivery.ts` → `presence.ts` → `tool.ts` → `notify.ts` → the language/asset/text helpers → `connectors/feishu.ts` → the wiring in `index.ts`.

Convention: the signatures below are taken from the implementation, and the values the Host actually passes may be wider (`unknown`), with each module narrowing them internally; every module takes DSH structural types only from `types.ts` and never statically depends on a DSH package.

## Cross-module contracts

- **Dependency direction is one-way**: `index.ts` → `turn/tool/presence/delivery` → `notify/text/i18n/language/cues/icons/config` → `platform/*` → `run.ts`; `delivery` additionally depends on `connectorText` from `connectors/feishu.ts`. `turn` does not import the implementation of `delivery` and only receives a `Notify` function; `delivery` does not import `turn` either.
- **One desktop outlet**: every popup and every sound goes through `delivery.notify` only; `turn.ts`, `tool.ts` and `presence.ts` do not spawn and do not touch `node:child_process`. Feishu is an additional outlet triggered inside `delivery.send`, and it is likewise not part of the turn logic. Tests can therefore replace the whole desktop delivery chain with one fake `Notify` function and observe the additional channel with one fake `Connector`.
- **One snapshot per decision**: every `turn/end`, `observeApproval`, `observeQuestion` and every `delivery` send calls `options.current()`; a volatile field's "latest value" appears only in such a snapshot, and no cache spans decisions.
- **Key conventions**: queues, `announcedAt` and `lastSeen` use `String(session.id)`; `turns` state uses the Session object the Host passes; `notify` enqueues by `exec.agent.id`. At runtime these three are usually the same id, but the write points differ.
- **Text has only one direction**: the Markdown the model produces is cleaned by `plainText/oneLine/truncate` and then enters `notify`; the platform layer only escapes (AppleScript/PowerShell/XML) and makes no copy decisions.
- **Logs are a contract**: `debugLog`'s `event` names and fields are referenced by the README, the tests and the troubleshooting flow; before renaming one, check the test table in `docs/development.md`.

## `config.ts`

- **Responsibility**: define the 39 options and their defaults; parse the loader row's hand-written `config` tolerantly into a complete `Options`; dereference volatile fields; provide the latest snapshot for each decision; declare the schema of the settings form.
- **Public interface**:
  - `interface Options` (39 fields), `const DEFAULTS: Options`.
  - `resolveOptions(config: unknown): Options`.
  - `interface OptionSource { current(): Options }`, `createOptionSource(config: unknown): OptionSource`.
  - `Config: unknown` (the schemastery object; `undefined` when DSH is not installed).
- **Key invariants**:
  - `DEFAULTS` is both the documentation and every field's fallback; `resolveOptions` takes its key set as the source of truth and ignores unknown keys outright.
  - There are only three type rules: a boolean must be strictly boolean; a number must satisfy `Number.isFinite(value) && value >= 0`; a string must be strictly a string. Everything else falls back to the default. `null`, an array and a non-object config all mean "all defaults".
  - `dereference(raw)`: when the value is an object whose `get` is a function, call `get()` with that object as `this`; a throw counts as `undefined` (and then falls back to the default); an object without `get` is returned as is and then usually falls back on a type mismatch.
  - No schema-level validation: hand-written values such as `presenceWindowMs: 20` and `language: 'fr'` pass parsing (the former is 20 ms inside presence, the latter is equivalent to auto inside `resolveLocale`). The schema's `min/max/union` constrain only what the settings page writes.
  - `Config` declares only the 16 volatile fields (including `feishuSend` and `feishuTarget`), all carrying `.default(...)` and `.volatile()`; without schemastery `Config` stays `undefined` and activation proceeds as usual.
  - `createOptionSource` caches nothing: `current()` reruns `resolveOptions` every time, so once a volatile reference is rewritten in place, the next decision sees the new value immediately.
  - schemastery is resolved through `createRequire(process.argv[1] ?? import.meta.url)` from the Host entry, not through a static import.
- **Failure modes**: any malformed field shape falls back to the default, so activation never fails because of config; a throwing `get()` on a volatile reference loses only that field; without a DSH installation there is simply no settings form.
- **Where it is tested**: `resolveOptions keeps defaults and ignores malformed overrides`, `resolveOptions follows live Config references...`, `createOptionSource re-reads the live fields on every call` and `debugPresence is a defaulted option and a live Host field` in `test/notify.test.js`; the "live" series in `test/plugin.test.js` (a settings change does not reload) and `switching feishuSend on applies to the next completed turn`.

## `turn.ts`

- **Responsibility**: maintain each Session's turn state (the first prompt as the title fallback, the last assistant text as the body); hold the decisions the lead queues through the `notify` tool; make the notification decision at `turn/end` in a fixed order; observe approvals and questions mid-turn and stamp the "already reminded" mark.
- **Public interface**:
  - `TurnState { label, detail }`.
  - `PendingDecision { skip?: true; title?; body?; level?; withSound?; seq? }`.
  - `PendingWrite { call; previous? }` — what `setPending` reports about the write it replaced.
  - `TurnQueue { setPending(agentId, decision): PendingWrite; hasPending(sessionId); stepsInTurn(sessionId); takePending(sessionId); wasAnnounced(sessionId) }`.
  - `TurnTracker extends TurnQueue`, plus `stateFor(session)`, `sessionTitleOf(session, state, active?)`, `handleEvent(session, event)`, `observeApproval(request?)`, `observeQuestion(request?)`, `forget(session)`, `clear()`.
  - `createTurnTracker({ ctx, options, record, notify })`.
- **Key invariants**:
  - `turns` is keyed by **Session object identity** (`Map<Session, TurnState>`), while queues and marks are keyed by `String(session.id)`. The Host must pass a stable object for the same Session, otherwise `label/detail` drift apart; tests always reuse the same `session` object.
  - `handleEvent` checks `activation.enabled` first and then `activation.leadOnly && session.header.origin === 'subagent'`; both are snapshotted when the tracker is created (that is, when the plugin activates) and do not follow volatile changes.
  - `user/message`: writes `textOf(content)` only when `label === ''`; `assistant/message`: overwrites `detail` when `oneLine(text) !== ''`, so the last non-empty assistant text is always kept.
  - The event table is fixed to four kinds; every other `event.type` is ignored:

| `event.type` | Field read | Effect |
| --- | --- | --- |
| `user/message` | `event.data.content` | The first non-empty prompt is stored as `state.label` |
| `assistant/message` | `event.data.message.content` | The last non-empty text is stored as `state.detail` |
| `turn/start` | none | Clears this Session's queue and `announcedAt` |
| `turn/end` | `event.data.reason` | Enters `endTurn`, consumes the state and cleans up |

  - Approvals and questions share the same default slots, but the body sources differ:

| Request | Default title | Default body | Queue |
| --- | --- | --- | --- |
| `approval/request` | Session title, `FALLBACK_TITLE` when absent | `text.approval({ tool, reason })`, `text.approvalFallback` when empty | Consumes this turn's decision; `skip` is discarded |
| `user-questions/request` | same as above | The first `questions[0].question`, `text.questionFallback` when empty | same as above |

  Both fix the cue to `attention` and, after `notify`, call `markAnnounced` on the Session when one exists.
  - `turn/start` clears this Session's `pending` and `announcedAt`; at `turn/end`, `endTurn` consumes the state and cleans up.
  - `setPending` runs `writeSeq += 1` first and then stores `{...decision, seq: writeSeq}`; a caller cannot forge a newer sequence number. An older decision for the same Session is overwritten (only the latest one is kept per turn).
  - `markAnnounced(id)` records the **`writeSeq` of that moment**, not the `seq` of the decision just consumed; as a result a "decision written after the approval" (`seq > announced`) can be told apart, while an old decision consumed by the approval satisfies `seq <= announced`.
  - `announcedAt` is cleared on `turn/start`, `turn/end`, `forget` and `clear`; `wasAnnounced` is true only within the current turn.
  - `sessionTitleOf` prefers `ctx.sessionTitle.get(session)?.title` (used only when `oneLine` is non-empty) and falls back to the first prompt on any exception; both are truncated to `labelMaxChars`.
  - `waitingOnChildren` looks only at agents with `agent.status === 'running'` that are not this Session's own agent, walks ancestors upward through `agent.session.header.parentSession` with a `seen` set against cycles, and finding the root counts as "the lead is merely waiting".
  - `observeApproval/observeQuestion` check `enabled` and `notifyOnAttention` first and then `takePending`; when the conditions are not met they do **not consume** the queue. Both are wrapped in `try/catch` as a whole, because a failing observation must never break the Host's waterfall.
  - `slot(value, fallback)`: the lead's slot goes through `plainText(oneLine())` first and an empty string uses the default; the approval cue is fixed to `attention` regardless of the lead's `level`.
  - The approval reason is taken in the current language: `locale === 'zh'` uses `displayReason.zh ?? .en ?? reason`, otherwise `en ?? zh ?? reason`; the body uses `text.approval({tool, reason}) || text.approvalFallback`. A question takes the first `questions[0].question` and falls back to `questionFallback` when empty.
- **The decision order inside `endTurn`** (matching the code, not the summary order in the file-header comment):
  1. `active = options.current()`, `resolveLanguage` + `notificationText(locale)`, `snapshot`.
  2. Take `queued = takePending(key)` and `announced = announcedAt.get(key)`, and delete the mark; compute `autoOutcome = error | blocked | max-tokens`; clear `state.detail`.
  3. `plan = planNotification(...)` (`null` when the outcome switches are not satisfied).
  4. `queued.skip && !autoOutcome` → `fallback-skipped / queued-skip`, return.
  5. `!autoOutcome && queued !== undefined && announced !== undefined && (queued.seq ?? 0) <= announced` → `fallback-skipped / announced`, return.
  6. `queued !== undefined && !queued.skip` → `queued-send`; `cue = autoOutcome ? plan?.sound ?? levelCue : levelCue`; `notify(..., { withSound: queued.withSound, ignorePresence: autoOutcome, dndException })`, return.
  7. `announced !== undefined && !autoOutcome` → `fallback-skipped / announced`, return.
  8. `plan === null` → return (the outcome switches decide on silence).
  9. `!autoOutcome && active.suppressWhileChildrenRun && waitingOnChildren(session)` → `fallback-skipped / children-running`, return.
  10. `notify(composeNotification(plan, {}, plan.sound), { ignorePresence: autoOutcome, dndException })`.
- **The do-not-disturb exception rides with the outcome**: steps 6 and 10 pass `dndException = completed | blocked | error | undefined` (`completed` for a normal finish, `blocked` for a blocked turn, `error` for a failed one, `undefined` for max-tokens/aborted). `observeApproval` and `observeQuestion` pass `blocked`, because the user is blocked on the request. `delivery` turns that into a bypass only when the matching `dndNotifyCompleted`/`dndNotifyBlocked`/`dndNotifyError` switch is on.
- **Where `autoOutcome` draws the line**: `error/blocked/max-tokens` skip the lead's `skip`, skip the presence gate, skip `children-running` and skip the `announced` interception; they still obey their own outcome switches, though — with `notifyOnError: false` `plan === null` and the automatic fallback stays silent at step 8. They also still obey Do Not Disturb: while the system is quiet, the delivery gate suppresses them unless their exception switch is on. If the queue holds a non-skip message at that point, step 6 sends it first (with `levelCue`). `aborted` is **not** an `autoOutcome`, so presence, `children-running`, `skip` and `announced` all apply to it.
- **Four examples of `seq` and `announced`**: with no queue, an approval stamps `N`, and at the end of the turn `queued` is `undefined` with `announced = N` → step 7 stays silent; a queue entry with `seq = N` stamped `N` by the approval → step 5 stays silent; a decision with `seq = N+1` written after the approval → step 5 does not hold and step 6 sends; an approval request without `agent.session` neither takes the queue nor stamps it, and the end of the turn proceeds as usual.
- **Failure modes**: a throwing `sessionTitle` loses only the title; the observer functions never throw; an approval without `agent/session` uses `FALLBACK_TITLE` and neither consumes nor stamps; `turns`, `pending`, `calls` and `announcedAt` are released only on `session/disposed` or lifecycle cleanup, so the number of Sessions bounds memory in a long-lived profile.
- **Where it is tested**: the vast majority of the `test/plugin.test.js` cases (85) cover it indirectly through `activate`/`apply`: queues/slots, plan A, presence, the global sound switch, children, live fields, title fallback, the reminder switch and the Feishu channel wiring. `turn.ts` is not among the public exports of `index.ts`, so it has no direct unit test.

## `delivery.ts`

- **Responsibility**: the plugin's only delivery entry. One call completes the presence gate, decides whether Do Not Disturb suppresses the whole reminder (or an exception lets it through), assembles the platform request, spawns the notification, plays the cue, hands the same text to the connector when needed and writes the debug log; upper modules only compose text and never touch a process.
- **Public interface**:
  - `type Recorder = (event: string, fields?: Record<string, unknown>) => void`.
  - `NotifyFlags { withSound?: boolean; ignorePresence?: boolean; dndException?: 'completed' | 'blocked' | 'error' }`.
  - `type Notify = (session, notification: ComposedNotification | null, flags?) => void`.
  - `Delivery { notify; dispose() }`, `createDelivery(deps)`, `createRecorder(file): Recorder`; `deps.connector?: Connector`.
- **Key invariants**:
  - `notify` returns immediately when `initial.enabled === false` or `notification === null`; `enabled` is the snapshot taken at creation.
  - The presence gate runs only when there is a session and `ignorePresence !== true`; a suppressed notification records `presence-watching`. `ignorePresence` is passed only by `turn.ts`, for `autoOutcome`.
  - After the presence gate, `notify` always asks `dndActive()` and defers the actual send until the probe answers. With DND on and no matching exception, it records `dnd-skipped` and sends nothing at all — no popup, no cue, no Feishu copy. With `dndException` matching `dndNotifyCompleted`, `dndNotifyBlocked` or `dndNotifyError`, it records `dnd-bypassed` and delivers normally. A probe failure is fail-open (`on: false`).
  - `send` cleans the title once more with `plainText` and leaves the body as it is (compose already flattened it); the icon is chosen by `notification.sound`; `appName`, `urgency` and `timeoutMs` use the snapshot taken at creation. It then calls `sendViaConnector(message)` first and spawns the desktop notification afterwards; the connector is not awaited and does not affect the desktop path.
  - `sendViaConnector` reads `feishuSend` and `feishuTarget` fresh on every delivery; a falsy `feishuSend` returns immediately, and a missing `connector` records `connector-skipped / connector not wired`. The text comes from `connectorText(title, body)`; the connector Promise's `ok/unsupported/failure/reject` outcomes record `connector-sent`/`connector-skipped`/`connector-failed` respectively, and an exception never escapes.
  - Cue and notification run in parallel inside `send`: spawn the notification first and then (by default) `playCueIfAllowed(notification.sound)`; that gate only reads `soundEnabled` fresh and records `sound-skipped / muted` when off. Do Not Disturb is already decided for the whole reminder, so a notification that reaches `send` is cleared to play its cue. When `sounding` is true it records `sound-skipped / busy`, which keeps two turns that end together from overlapping their sounds.
  - The DND probe is always asked; it caches for 2 seconds and concurrent requests share the same in-flight Promise; a failed probe is treated as "not enabled" (fail open), and `dnd-probe-failed` is recorded only when `probe` is non-empty.
  - Log event names are an external contract: `sent/failed/spawn-failed/sound-played/sound-failed/sound-spawn-failed/sound-skipped/presence-watching/dnd-probe-failed/dnd-skipped/dnd-bypassed/connector-sent/connector-skipped/connector-failed`.
  - In the notification result `code === undefined` counts as "the platform never started at all" and records `failed`; everything else (including a non-zero code) records `sent`, with `code/signal/stderr` recorded as is. Note that the three platforms differ in their `delivered` detail: Linux omits `code` when spawn fails, while macOS/Windows carry `code: null`, so on those two a spawn failure lands as `sent` (`code: null`) — an actual behavior worth knowing when reading the logs.
- **Failure modes**: `backend.notify` throwing synchronously → `spawn-failed`; a rejected Promise → `failed`; a cue spawn/play failure affects only the sound; an unavailable connector records one `connector-skipped` line and neither resends nor silences the desktop notification; when the log file is not writable, `appendFile(...).catch(() => {})` swallows it silently.
- **Where it is tested**: the send/sound/DND/presence/volume/disabled cases in `test/plugin.test.js` (including the global sound switch), plus the Feishu channel's `stays off until switched on`, `also sends after the popup`, `switching feishuSend on applies to the next turn`, `configured receiver reaches connector`, `presence-silenced is not sent to Feishu`, `failed connector send leaves the popup untouched` and `unavailable connector is a skip`; `test/connector.test.js` covers the connector itself.

## `presence.ts`

- **Responsibility**: subscribe to DSH's sessionStatus heartbeat stream, record when each Session was last being watched on the page, and answer `watching(session)`.
- **Public interface**: `Presence { watching(session: Session | undefined): boolean; stop(): void }`, `createPresence(ctx, options, record)`.
- **Key invariants**:
  - `watchPresence` is the activation snapshot: when it is false or there is no `sessionStatus` service, nothing is subscribed at all and `watching` is always false.
  - `lastSeen` is updated only when `frame.type === 'changed'` and `frame.state !== undefined`; `baseline` is a replay and does not count as a live heartbeat.
  - `watching` reads `presenceWindowMs` fresh every time: `lastSeen` exists and `now - at <= presenceWindowMs`; `session === undefined` is always false.
  - The subscription is aborted with the plugin through an `AbortController`; `stop()` sets `stopped` and clears `lastSeen`.
- **Failure modes**: when `follow()` throws it records `presence-failed` and calls `logger.warn`, so presence switches off but the plugin keeps running; `lastSeen` does not reclaim old Sessions (only `stop()` clears it), so its upper bound is the number of Sessions seen.
- **Where it is tested**: the fresh/stale/other-Session/baseline/failure/`watchPresence: false` cases in `test/plugin.test.js`; the browser-side frame producer is in `test/client.test.js`.

## `tool.ts`

- **Responsibility**: register the `notify` tool; remove that tool from members and add a guard; inject into the lead the standing call policy and the "no decision yet this turn" reminder.
- **Public interface**:
  - `NOTIFY_GUIDANCE`, `DECISION_REMINDER` (English string constants, examples included).
  - `registerNotifyTool(ctx, options, turns)`, `registerMemberMasks(ctx, options, record)`, `registerGuidance(ctx, options, turns)`.
  - `ToolResult { queued; skipped?; reason?; title?; body?; level?; sound?; call?; previous? }`, `ToolDefinition`.
- **Key invariants**:
  - The tool is registered only when `options.tool` is truthy. Input rules: `title` longer than 120 code points throws outright (`Array.from` counting); `body` is `slice(0, 500)`; `level` must be a key of `LEVELS`, otherwise `success`; the sound plays only when `sound !== false`; `skip: true` wins.

| Parameter | Type | Rule |
| --- | --- | --- |
| `title` | string | At most 120 code points, throws when exceeded; empty uses the Session title |
| `body` | string | Truncated to 500 characters and then passed through `plainText/oneLine`; empty uses the turn summary |
| `skip` | boolean | `true` enqueues only `{ skip: true }` and does not send |
| `level` | enum | `success`/`info`/`warning`/`error`, deciding the icon and cue; unknown values count as `success` |
| `sound` | boolean | Only an explicit `false` mutes the sound; the default is `true` |

  - The enqueue key is `exec.agent.id`, not the session id; without `exec.agent` the tool result is still returned but nothing is enqueued (the tests enqueue through `{ agent: { id: 's1' } }`).
  - A repeat call is last-write-wins: `setPending` replaces the still-queued decision and returns `{ call, previous }`; the tool receipt names the call index and, when it replaced a message, that message's title and body (a replaced `skip` is named as a skip). `turn/start` and `turn/end` reset the call counter. The receipt is English-only because the model reads it.
  - The tool's `render` writes English-only receipts from `RECEIPT_TEXT` in `tool.ts` (`queued`/`silent` plus the repeat-call hints); the popup copy in `notify.ts` is the only bilingual notification text, so there is no receipt-language exception to the `language` setting.
  - Member removal is enabled only when `leadOnly` is truthy: `agent/created` (`{ global: true }`) calls `agent.ctx.tools.restrict({ deny: ['notify'] })` on agents with `origin === 'subagent'`; `agent/disposed` releases the matching disposer; members that already exist at activation are removed right away; `ctx.tools.guard` rejects a member's residual call to `notify` with the error code `NOTIFY_LEAD_ONLY`.
  - Guidance is registered only when `guidance && tool` (false for either means neither): `systemPrompt.section` has `order` 3200 and `systemPrompt.context` has `order` 130; both return an empty string for Sessions with `origin === 'subagent'`. The reminder returns an empty string when `hasPending(session.id) || wasAnnounced(session.id)`, and on every fourth request (`stepsInTurn % 4`), so it appears once in four.
- **Failure modes**: a missing `agent.ctx` makes `restrict` throw → records `tool-hide-failed` and does not affect activation; the guard is registered only when the tool is on too; when the tool is off the guidance disappears along with it (that is the code's behavior, contrary to the intuition that guidance is independent).
- **Where it is tested**: tool enqueue, slots, repeat-call receipts, member removal, guard, guidance and reminder stop/resume in `test/plugin.test.js`; the `NOTIFY_GUIDANCE`/`DECISION_REMINDER` text assertions in `test/notify.test.js`.

## `notify.ts`

- **Responsibility**: turn the `turn/end` reason into a default notification plan; implement the two-slot composition of "title + body"; define `LEVELS` and `FALLBACK_TITLE`.
- **Public interface**: `planNotification(reason, snapshot, options, text): NotificationPlan | null`, `composeNotification(planned, override, cue): ComposedNotification`, `LEVELS`, `FALLBACK_TITLE`, `NotificationText`, `LocalizedNotificationText`, `NOTIFICATION_TEXT`, `notificationText(locale)`.
- **Key invariants**:
  - This module owns the user-facing notification copy (popups only): `NotificationText` is the resolved shape (strings and formatters), `LocalizedNotificationText = LocalizedText<NotificationText>` is the bilingual table, and `notificationText(locale)` returns the resolved shape. Tool receipts live in `tool.ts` and stay English.
  - `completed` → `notifyOnCompleted`; title `titleCompleted` or the Session title; body the last assistant text; cue `completed`.
  - `error` → `notifyOnError`; title `titleError`; body `clean(reason.error.message ?? snapshot.detail) || text.errorFallback`; cue `error`.
  - `blocked`/`max-tokens` → `notifyOnAttention`; title `titleAttention`; body fixed to `text.blocked`/`text.maxTokens`; cue `attention`.
  - `aborted` → `notifyOnAborted`; title `titleAttention`; empty body; cue `attention`.
  - `interrupted`, `forked` and unknown kinds → `null`, never popping up.
  - The title is finally truncated to 120 characters; the Session title goes through `labelMaxChars` first and the body through `detailMaxChars`; `plainText` first, then `oneLine`.
  - `composeNotification` overrides slot by slot: an empty or absent override string keeps the default; the title is truncated to 120 again; the body is only flattened and never truncated (the lead's 500-character cap lives in the tool); cue priority is `cue ?? planned?.sound ?? null`.
  - A planned title is never empty: an empty one uses `FALLBACK_TITLE` (`'DSH'`).
  - How `LEVELS` map to assets: `success → completed → icons/ok.png + sounds/bounce.ogg`; `info`/`warning → attention → icons/attention.png + sounds/spring.ogg`; `error → error → icons/error.png + sounds/fail.ogg`. An unknown cue takes the completion icon and plays nothing.
- **Failure modes**: an unknown cue is not treated as an error: `iconFor` falls back to the completion icon and `cueFor` returns an empty string so nothing plays; `composeNotification(null, {}, null)` yields `{title:'DSH', body:'', sound:null}`. The fallback branch never reaches this point (step 8 already excluded `plan === null`), but the queued branch can: with `autoOutcome` and the outcome switch off, `plan` is `null` while the title/body can still be composed from the lead's slots or `FALLBACK_TITLE`.
- **Where it is tested**: the planning/bilingual/slot/length/asset/`LEVELS` cases in `test/notify.test.js`; the end-to-end copy assertions in `test/plugin.test.js`.

## `i18n.types.d.ts`, `i18n.ts` and `language.ts`

- **Responsibility**: `i18n.types.d.ts` only defines the vocabulary: `Locale`, `Localized<Value>` (one value in both languages) and `LocalizedText<Text>` (a text definition whose every field is a `Localized` pair). `i18n.ts` only resolves a `LocalizedText` table to one language (`localizeText`) and decides the language (`normalizeLocale`, `resolveLocale`); it holds no copy. `language.ts` probes the language preference DSH stored and returns `{locale, source}`. Concrete copy lives with its owner: `notify.ts` declares `NotificationText`, `LocalizedNotificationText`, `NOTIFICATION_TEXT` and `notificationText(locale)`; `src/client/ui/copy.ts` declares `UiCopy`, `LocalizedText<UiCopy>`, `UI_TEXT` and `uiText(locale)`.
- **Public interface**: `Locale`, `Localized<Value>`, `LocalizedText<Text>`, `localizeText(text, locale)`, `normalizeLocale(value)`, `resolveLocale(signals)`, `LocaleSignals`; `readLocalePreference(ctx)`, `resolveLanguage(ctx, options)`, `LocaleReading`, `ResolvedLanguage`; `NotificationText`, `LocalizedNotificationText`, `NOTIFICATION_TEXT`, `notificationText(locale)`.
- **Key invariants**:
  - Only `zh`/`en` are produced; `normalizeLocale` treats only the primary tag `zh` as Chinese, so `zh-CN/zh_Hant/ZH` are all Chinese and everything else (including `ja` and absence) is English.
  - `resolveLocale` order: `override` being `zh`/`en` → the DSH preference (non-empty `preference`) → `LC_ALL`/`LC_MESSAGES`/`LANG` → English.
  - Preference probe order: the `config.preference` of the row in `clientModules.graph().entries` whose id matches `/(?:^|-)locale$/`; otherwise the `value.preference` of the entry with `ns === 'locale'` in `settings.describe()`; otherwise none. `readLocalePreference` caches nothing, and `resolveLanguage` caches for 1 second through `storedPreference` (by `ctx` identity).
  - `resolveLanguage` decides the locale afresh on every call, so after `language` changes in the panel the next notification changes with it; only the preference read is cached.
  - `localizeText` walks every row of the table: a string stays a string and a formatter stays a function. `LocalizedText<Text>` makes a missing `zh` or `en` field a compile error, and the function never invents a key.
  - The panel copy is not injected: `src/client/ui/copy.ts` owns `UI_TEXT`; `scripts/build-client-bundle.mjs` concatenates the compiled client modules after both tsc passes, strips their ESM import/export, injects only the generic `localizeText`/`resolveLocale` runtime into `dist/client.js`, and rejects any remaining top-level import/export or duplicate declaration. `pnpm run build` is two tsc invocations plus that script.
  - Only user-visible text is bilingual: notification bodies, panel copy, Feishu text, locale metadata and the README/docs. Config-schema descriptions, the `notify` tool's description, parameter descriptions and receipts, the guidance/reminder prompt, and the platform/connector internal error logs stay English, because developers or the model read them rather than the end user.
  - The full preference probe order:

| Order | Probe | Success condition | `source` |
| --- | --- | --- | --- |
| 0 | The plugin's `language` setting | A direct `zh`/`en` hit | Not counted in `source` |
| 1 | `clientModules.graph().entries` | The id ends with `locale` and `config.preference` is non-empty | `client-modules` |
| 2 | `settings.describe()` | An entry with `ns === 'locale'` and a non-empty `value.preference` exists | `settings` |
| 3 | `process.env` | The first non-empty of `LC_ALL` → `LC_MESSAGES` → `LANG` | `none` |
| 4 | Fallback | English | `none` |
- **Failure modes**: a missing graph/settings, a wrong shape and a throwing `describe()` all count as "this step has no answer" and the next step follows; when every probe fails it falls back to the environment variables and then to English. Every required row of a `LocalizedText` table has both languages, so a missing field is a compile error rather than a missing popup.
- **Where it is tested**: `test/i18n.test.js` (normalization, priority, `localizeText`, probe order, caching); the copy completeness and wording in `test/notify.test.js`; language switching and `auto` following in `test/plugin.test.js`; the panel copy across a language switch in `test/client.test.js`.

## `cues.ts` and `icons.ts`

- **Responsibility**: resolve the sound/icon values in the configuration into an absolute path or a theme name usable on the current platform; map a cue key to files and icons.
- **Public interface**: `Cue`, `CueFiles`, `resolveSound(sound, packageDir)`, `resolveCueFiles(options, packageDir, format)`, `cueFor(cues, cue)`; `IconSet`, `resolveIcon(icon, packageDir?, dataHome?)`, `resolveIcons(options, packageDir)`, `iconFor(icons, cue)`.
- **Key invariants**:
  - Path rules: `~/...` expands to home; a value starting with `/` is used as is; anything else is relative to the plugin package directory; a path is returned only when `existsSync` is true, otherwise the sound becomes `''` and the icon becomes `''`.
  - When `cueFormat === 'wav'`, the `.ogg` is replaced by a `.wav` of the same name and used only when it exists; otherwise the original file stays.
  - `resolveCueFiles`: a missing `error` file falls back to `attention`; a missing completion sound simply means silence.
  - `resolveIcon` treats a value without `/` as an icon theme name: it searches `icons/hicolor/<size>/apps/<name>.png` under `$XDG_DATA_HOME` or `~/.local/share` from largest to smallest; when none is found it returns the theme name as is (leaving the resolution to the notification daemon).
  - The icon set falls back to the completion icon; `iconFor` returns the completion icon for an unknown cue; `cueFor` returns `''` for an unknown cue.
- **Failure modes**: a missing file only disables that sound/icon and does not affect the popup; when `readdirSync` fails the theme name is handed out as is; a whitespace-only configuration counts as empty.
- **Where it is tested**: the path/theme name/player/default asset cases in `test/notify.test.js`; `test/platform.test.js` covers `cueFormat` and `.wav` selection.

## `text.ts`

- **Responsibility**: the only cleaning pipeline for notification text: take text out of content blocks, collapse whitespace, truncate by character budget and strip Markdown.
- **Public interface**: `textOf(content: unknown): string`, `oneLine(text: unknown): string`, `truncate(text: string, max: number): string`, `plainText(text: unknown): string`.
- **Key invariants**:
  - `textOf` concatenates only blocks with `type === 'text'` whose `text` is a string and ignores the rest.
  - `oneLine` replaces control characters with spaces, collapses consecutive whitespace into one space and trims; a non-string returns an empty string.
  - `truncate` counts code points with `Array.from` (never splitting a surrogate pair) and, when over the limit, keeps the prefix and appends `…`; the limit is at least 1.
  - `plainText` turns `< > * _ \` # [ ]` into spaces, collapses whitespace line by line, drops empty lines, and removes extra spaces on both sides of Chinese and English punctuation as well as spaces between Chinese characters; a non-string returns an empty string.
- **Failure modes**: every function is total for any input; empty input yields an empty string; `plainText` is lossy (which is exactly why the notification daemon never renders it as Markdown).
- **Where it is tested**: the text cases in `test/notify.test.js`; the Markdown-reply flattening cases in `test/plugin.test.js`.

## `types.ts`

- **Responsibility**: describe only the shape of the DSH Host APIs the plugin uses, so the package does not depend on a DSH package; it also provides `optionalService(ctx, name)`.
- **Key invariants**: `PluginContext` declares only the members used (`effect/on/get/logger/tools/agents/systemPrompt/fiber/inject?/settings?`); `SessionStatusService.follow(signal)` returns an `AsyncIterable`; `ConfigRef<T>` is just `{ get(): T }`; `Disposer` is `() => void`; the `Connector`'s `send(text, target)` and the `DisposableConnector`'s `dispose()` form the additional-channel contract, which, like the desktop backend, "never throws and never rejects".
- **Failure modes**: this is types rather than runtime; `optionalService` normalizes `undefined`/`null` into "this service is absent", and other shape errors are left for the caller to probe.
- **Where it is tested**: covered indirectly by all Host tests; there is no standalone test.

## `connectors/feishu.ts`

- **Responsibility**: the optional Feishu additional channel. Once `feishuSend` is on, `delivery` hands it the notification text already decided to be sent, and it finds `lark-cli`, probes the signed-in account and sends one `im +messages-send`. It owns only "how to send" and does not decide "whether to send".
- **Public interface**:
  - `FEISHU_CONNECTOR = 'feishu'`.
  - `parseAuthStatus(stdout): FeishuProbe`, `resolveFeishuCli(env?): string | undefined`, `sendArgs(target, text): string[]`, `connectorText(title, body): string`.
  - `FeishuProbe { ready; userId?; userName?; reason? }`.
  - `FeishuChannel extends Connector { probe(): Promise<FeishuProbe>; send(text, target): Promise<ConnectorResult>; dispose(): void }`, `createFeishuChannel(deps)`.
  - `FeishuChannelDeps { record; env?; cli?; run?; resolveCli? }`; `run`/`resolveCli`/`cli` are injectable test seams.
- **Key invariants**:
  - Nothing spawns at creation; the first `send`/`probe` finds the CLI and probes the account, and the answer is cached for 30 seconds; concurrent calls share the same in-flight Promise; if the cached reason is `lark-cli not found` and the CLI has appeared since, the TTL is skipped and the probe runs again.
  - CLI discovery order: the `bin/lark-cli` beside the package resolved by `createRequire(import.meta.url).resolve('@larksuite/cli/package.json')` (with `.exe` on Windows), otherwise a directory-by-directory search over `PATH`/`Path`; only files that really exist are returned.
  - The account probe is fixed to `lark-cli auth status --verify --json`; `parseAuthStatus` prefers `identities.user` (`available && verified`) and otherwise falls back to `identities.bot` (`verified && openId`), returning `ready: false` when neither is usable; no shape error ever throws.
  - The send arguments are fixed to `['im', '+messages-send', '--text', text, ...address, '--format', 'json']`; a `target` starting with `oc_` is `--chat-id` and any other non-empty value is `--user-id`; an empty target is replaced by `send` with the probed `userId`, and if that is still empty the send fails.
  - `connectorText` reuses the notification's two slots: one line from `oneLine(title)` and one from `oneLine(body)`, joined with `\n`, at most 2000 characters (when truncated, 1999 characters plus `…`); empty text is rejected inside `send`.
  - Every `send` failure becomes a `ConnectorResult`: no CLI → `unsupported: true`; not signed in / probe failed → `ok: false` plus the reason in `detail`; a non-zero exit → the stderr (first 500 characters)/spawn error/exit code as `detail`.
  - Writes through `record` are themselves wrapped in `try/catch`; `dispose()` uses `killAll` to kill the child processes this channel still holds.
- **Failure modes**: any probe or send exception becomes `{ ok: false, ... }` and never rejects; while the account is not signed in it probes at most once every 30 seconds and records `connector-probe`; `connector-sent` is recorded only when `ConnectorResult.ok` is true, `connector-skipped` for `unsupported` and `connector-failed` for the rest (written by `delivery`).
- **Where it is tested**: `test/connector.test.js` (24 cases): CLI discovery (in-package/PATH/missing), `parseAuthStatus` with user/bot/malformed input, `sendArgs` with chat/user/format, `connectorText` flattening and truncation, probe caching and concurrency, send success/not signed in/CLI missing/empty text/failure detail, and `dispose` killing child processes; the eight Feishu cases in `test/plugin.test.js` cover the wiring from `delivery` to a fake `Connector`.

## `index.ts`

- **Responsibility**: wiring only, no decisions. The order is: resolve options → build the option source → pick the desktop backend → locate the package directory → resolve icons/sounds → build the recorder → record this activation's language → build presence → build the connector → build delivery → build the turn tracker → register the tool/member removal/guidance → subscribe to events → turn off the automatic settings form → register the unified teardown.
- **Public interface**: `name = 'dsh-attentive'`, `inject = ['tools', 'agents', 'systemPrompt']`, `apply(ctx, config)`, `activate(ctx, config, deps?: ActivationDeps)`; plus the pure functions and types re-exported for tests and npm consumers (including `createFeishuChannel`, `parseAuthStatus`, `sendArgs` and `connectorText`).
- **Key invariants**:
  - `packageDirectory()` is the parent of the directory `import.meta.url` points at: running from `src/index.ts` or `dist/index.js` both point at the package root, so resolving `icons/ok.png` and `sounds/bounce.ogg` does not depend on how it runs.
  - All four observation services (`settings`, `sessionStatus`, `sessionTitle`, `clientModules`) are obtained optionally through `ctx.get`/`ctx.inject`; a missing one only degrades and does not block activation.
  - `configureSettingsPage` uses `ctx.inject(['settings'], child => child.effect(() => child.settings?.configure?.({ auto: false }, fiber)))`, and the owner is the plugin's own fiber; without a settings service the child stays pending forever and the plugin keeps working.
  - `session/event` and `session/disposed` are forwarded to `turns.handleEvent` / `turns.forget` respectively; `approval/request` and `user-questions/request` are only observed before `return next()`, without claiming. Both are registered with `{ prepend: true }`: Cordis ends a waterfall at the first listener that does not call `next()`, and the Web app's forwarded Remote answerer claims the request from a position registered earlier, so a default-order observer would never run. Prepending changes only when the observer runs, not who decides.
  - `activate` is the implementation of `apply`; `ActivationDeps.connector` exists only so tests can replace the channel, the Host does not pass it, and activation creates `createFeishuChannel({ record })` itself and owns it.
  - The lifecycle teardown order is `delivery.dispose()` → `connector.dispose()` → `turns.clear()` → `presence.stop()`: kill the desktop child processes first, then the connector child processes, then drop the queues/state, and finally stop the heartbeat stream.
- **Failure modes**: exceptions from optional services are swallowed by their own modules; `apply` itself has no try/catch, so a throw during construction (backend/recorder/presence/connector) fails this activation, but all of these are pure construction and spawn nothing.
- **Where it is tested**: the `test/plugin.test.js` harness calls `activate` directly, records listeners/disposers through a fake ctx and asserts the settings-form policy, the lifecycle and every end-to-end behavior; `test/client.test.js` covers the other half.

## Log events and fields

When `debugLog` is non-empty, `createRecorder` appends one JSON line to the file: `{"at": ISO time, "event": ..., ...fields}`. The event names and main fields are as follows; the tests and the README troubleshooting flow depend on them:

| `event` | Main fields | Meaning |
| --- | --- | --- |
| `locale` | `locale`, `source` | The language this activation speaks, and the preference probe |
| `sent` | `title`, `body`, `icon`, `code`, `signal`, `stderr` | The notification command ran (or at least returned an exit code) |
| `failed` | `title`, `error` | The notification never started |
| `spawn-failed` | `error` | The synchronous spawn threw |
| `sound-played` | `file`, `code`, `signal` | The sound command succeeded |
| `sound-failed` | `file`, `error` | The sound command failed or rejected |
| `sound-spawn-failed` | `file`, `error` | Spawning the player threw synchronously |
| `sound-skipped` | `reason` (`busy`/`muted`), `cue` | The previous cue is still playing, or the user muted every cue |
| `dnd-probe-failed` | `command`, optional `code` or `error` | The DND probe cannot answer (fail open) |
| `dnd-skipped` | `outcome` (`completed`/`blocked`/`error`/`null`) | Do Not Disturb suppressed the whole reminder (`null` for max-tokens/aborted) |
| `dnd-bypassed` | `outcome` (`completed`/`blocked`/`error`) | The matching exception switch let the reminder through Do Not Disturb |
| `presence-watching` | `session` | The user is watching, so presence suppressed the notification |
| `connector-probe` | `connector`, `ready`, optional `reason` | One real result of the Feishu account probe |
| `connector-sent` | `connector`, `code`, `detail` | The Feishu channel accepted a message |
| `connector-skipped` | `connector`, `reason` | The channel is not wired or unusable, so nothing was sent |
| `connector-failed` | `connector`, `error` | The probe or the send failed |
| `queued-send` | `session`, `outcome` | What was delivered is a decision the lead queued |
| `fallback-skipped` | `reason`, `session`, `outcome` | The automatic fallback was skipped; `reason` is `queued-skip`/`announced`/`children-running` |
| `tool-hidden` | `session` | A member's `notify` was removed |
| `tool-hide-failed` | `session`, `error` | The removal failed |
| `presence-failed` | `error` | The heartbeat stream dropped or the subscription failed |

Log writes themselves do not block: `appendFile(...).catch(() => {})`; when the file is not writable they are dropped silently and never affect notifications.

## Pointers to the other halves

`src/client.ts` is the browser-half entry; `src/client/core/*` holds the presence store, panel store/model, connector helpers and value helpers, while `src/client/ui/*` holds the panel copy, styles, controls and the four detail-page sections. The build concatenates those modules into the single `dist/client.js` and injects only the generic resolver from `i18n.ts`; the single-file build, store contract and write protocol are in `docs/client.md`. `src/platform/*` is the cross-platform backend, whose contract, shared `run()` logic and the steps for adding a platform are in `docs/platform.md`. `src/connectors/feishu.ts` serves only the Host's additional channel; the browser side takes part only through the panel switch and the account flow.

Next: `docs/platform.md` covers the commands, arguments and extension points of the three desktop backends.
