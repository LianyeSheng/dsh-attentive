# dsh-attentive architecture

English | [中文](/docs/architecture.zh.md)

This document answers: which running parts make up this plugin, how they communicate, which judgments a turn passes through from start to popup, and why these structures were chosen. It gives the big picture and the trade-offs; the functions and invariants of an individual module are in `docs/modules.md`, the platform commands are in `docs/platform.md`, and the browser half is in `docs/client.md`.

## 1. Positioning and the two halves

dsh-attentive is a presence-aware desktop notification plugin: it pops only when the user is not looking at this Session, it reminds at most once per turn, the copy the plugin writes itself is bilingual by default, and the detail page carries a built-in settings panel.

| Half | Artifact | Where it runs | Responsibility |
| --- | --- | --- | --- |
| Host | `dist/index.js` | DSH Host process (Node) | Subscribes to `session/event`, the approval and question waterfalls; decides whether to pop; spawns the notifier and the player; optionally hands the same notification to the Feishu connector; writes debug logs |
| Client | `dist/client.js` | DSH Web page (browser) | Decides whether the page is being watched, reports a heartbeat every second, and renders the settings panel on the plugin detail page |

The two halves have no socket, shared file, or RPC of their own; they communicate only through services DSH already provides: the Host reads the `changed` frames of `sessionStatus.follow()`, and the Client calls `remote.sessionStatus.mark()`; the settings panel goes through `remote.settings`, and after it writes back to the profile the settings service updates the Host's volatile fields in place; the connector group's account status comes from `remote.connectorAccounts.watch()`. `dist/` does not go into git and ships only with the npm package (see `docs/development.md`).

## 2. Runtime topology

```mermaid
flowchart LR
  subgraph PAGE["浏览器页面"]
    C["插件 client 半边<br/>dist/client.js"]
  end
  D["DSH Host<br/>session/event · approval/request<br/>user-questions/request · sessionStatus"]
  P["插件 Host 半边<br/>dist/index.js"]
  S["DSH settings 服务<br/>describe / update"]
  N["通知后端<br/>notify-send / osascript / PowerShell"]
  A["播放器<br/>paplay / pw-play / afplay / SoundPlayer"]
  F["飞书连接器通道<br/>lark-cli im +messages-send"]

  D -->|"session 事件"| P
  P -->|"spawn 通知"| N
  P -->|"spawn 播放器"| A
  P -->|"feishuSend 时额外发送"| F
  C -->|"心跳 mark<br/>Remote sessionStatus"| D
  D -->|"changed 帧<br/>follow()"| P
  D -->|"connectorAccounts.watch"| C
  C -->|"Remote settings 写入<br/>update(ns, patch, revision)"| S
  S -->|"volatile 字段原地更新"| P
  S -->|"推送 config 引用"| C
  D -->|"client boot config"| C
```

Key points for reading the diagram:

- The Host process spawns both the notification and the sound directly; whether the browser is open or the page is in the foreground does not affect delivery.
- The heartbeat runs the other way: page → `sessionStatus.mark()` → DSH's sessionStatus service → the Host's `follow()` loop. The Host does not trust the page's self-reported “watching”; it trusts only the frames it received most recently.
- settings is the third path: the page writes the profile's settings document, and the settings service updates the volatile reference on the plugin row; that same reference is both read by the Host's next decision and pushed back to the page.
- Feishu is an **additional channel** beside the popup: when `feishuSend` is on, the same notification that already passed the presence gate is handed to `lark-cli` for one more send; the desktop popup and the Feishu send do not wait on each other, and their failures do not implicate each other.

## 3. Timeline of an ordinary turn

```mermaid
sequenceDiagram
  autonumber
  participant D as DSH Host
  participant B as 浏览器 / client 半边
  participant P as 插件 Host 半边
  participant X as 通知后端 / 播放器
  participant F as 飞书连接器 / lark-cli

  D->>P: session/event: turn/start
  P->>P: 清空 pending 与 announcedAt
  B->>D: 每秒 mark(acknowledge, throughTurn)
  D-->>P: sessionStatus.follow(): changed 帧
  P->>P: lastSeen[sessionId] = now
  D->>P: session/event: assistant/message
  P->>P: detail = 最后一条助手文本
  Note over P: 模型可调用 notify 工具
  D->>P: tools.notify.execute → setPending(seq)
  D->>P: session/event: turn/end
  P->>P: endTurn 决策顺序（下一节）
  alt 用户正在看
    P->>P: 记录 presence-watching，不 spawn
  else 需要投递
    opt feishuSend
      P->>F: lark-cli im +messages-send（不等待）
    end
    P->>X: spawn 通知命令（或 PowerShell / osascript）
    P->>X: spawn 播放器（受 DND 与 volume 控制）
    X-->>P: DeliveryResult（退出码 / stderr）
    P->>P: 追加 debug 日志 sent / failed
  end
```

The sequence diagram omits two details, which `docs/modules.md` covers: a `user/message` may also arrive before `turn/start` (the first prompt is the title fallback), and the automatic copy for `turn/end` is generated in `planNotification` and then still passes through the queue and presence filters.

## 4. Decision order at `turn/end`

The order below comes from the `endTurn` implementation in `src/turn.ts` (the file-header comment is only an overview, not a step-by-step order):

1. **Event entry**: `handleEvent` first checks `activation.enabled`; when `leadOnly` is true and `session.header.origin === 'subagent'` it returns immediately. Both are snapshotted at activation, not volatile.
2. **Take one settings snapshot**: `active = options.current()`, decide the language with `resolveLanguage(ctx, active)`, resolve that language's copy with `notificationText(locale)`, and assemble `{label, detail}`.
3. **Take the queue and the mark**: `queued = takePending(session.id)` (taking removes it), `announced = announcedAt.get(id)` and delete it immediately, because the mark belongs only to this turn; compute `autoOutcome = error | blocked | max-tokens`; clear `state.detail`.
4. **Compute the default notification**: `plan = planNotification(...)`. It is `null` when the result switches (`notifyOnCompleted/Error/Attention/Aborted`) are not satisfied; `completed/error/blocked/max-tokens/aborted` each carry a title, a body, and a cue.
5. **The lead explicitly asked for silence**: `queued.skip && !autoOutcome` → record `fallback-skipped / queued-skip` and return. Failure, blocked, and max-tokens are not affected by `skip`.
6. **Already spoken by an approval or question**: `!autoOutcome && queued && announced && (queued.seq ?? 0) <= announced` → record `fallback-skipped / announced` and return. The comparison is on the write sequence: only a newly written decision newer than the mark continues.
7. **Deliver the lead's message**: `queued && !queued.skip` → record `queued-send`, cue takes `autoOutcome ? plan?.sound ?? levelCue : levelCue`, and `notify(...)` returns with `ignorePresence: autoOutcome` and `dndException` (`completed`, `blocked` or `error` for those outcomes). Slots the lead did not write are filled in by `composeNotification` with defaults.
8. **This turn already reminded**: `announced && !autoOutcome` → record `announced` and return. This covers the case where there is no new queue.
9. **The result itself is silent**: `plan === null` → return. The automatic copy is still governed by the result switches.
10. **The lead is only waiting on workers**: `!autoOutcome && suppressWhileChildrenRun && waitingOnChildren(session)` → record `children-running` and return.
11. **Fallback delivery**: `notify(composeNotification(plan, {}, plan.sound), { ignorePresence: autoOutcome, dndException })`.

Only after step 11 does control enter `delivery.notify`: the presence gate and the Do Not Disturb gate live in `delivery`, not in `turn`; approvals/questions do not pass `ignorePresence` but do pass `dndException: 'blocked'`, and only failure-type outcomes pass `ignorePresence`.

## 5. Approvals and questions: how plan A differs

Approvals (`approval/request`) and structured questions (`user-questions/request`) happen in the middle of a turn, and the listener is a **passive observer**: after calling `observeApproval` / `observeQuestion` it unconditionally `return next()` and never claims the request, so the responder, the approval policy, and the native waterfall are all unaffected.

Passive does not mean late. Both listeners are registered with `{ prepend: true }`, because Cordis ends a waterfall at the first listener that does not call `next()`, and the Web app's forwarded Remote answerer — which claims the interactive request — is registered before this plugin. At the default position the observer would never run: the answerer decides and the popup would be lost. Prepending changes only when the observer runs; it still `return next()`, so who decides is unchanged.

They differ from an ordinary turn in only four points:

1. **Timing**: pop immediately, without waiting for `turn/end`, because this is exactly the moment when the user has to act.
2. **The queue is consumed**: `takePending` takes away the messages already queued in this turn and overwrites the approval/question default copy slot by slot with the lead's title/body; `skip: true` is discarded here (`lead === undefined`), because blocking itself cannot be suppressed by “no reminder needed this turn”.
3. **Fixed attention**: the icon and the sound are fixed to `attention`, ignoring the `level` the lead chose.
4. **Marking**: `markAnnounced(session.id)` records the current `writeSeq`. Steps 6 and 8 of `turn/end` use it to skip the automatic fallback; only “a new decision written after the mark” (`seq > announced`) or failure/blocked/max-tokens keeps it talking, and Do Not Disturb can still suppress the result unless the matching exception switch is on.

With `notifyOnAttention: false` an approval/question neither pops nor consumes the queue; the queue is left to `turn/end`. presence still applies: while the user is looking at the page the approval is silent too, and it pops only after the heartbeat expires. Note that in the implementation `markAnnounced` runs unconditionally after `notify`, even when this popup was silenced by presence; a silenced approval therefore still stops this turn's automatic fallback from popping.

## 6. The three configuration paths

| Path | Fields covered | When it takes effect | Where it is written |
| --- | --- | --- | --- |
| Plugin row `config` | All 39 items | The 23 non-volatile ones are resolved at `apply`; a change requires reloading the plugin | The row configuration in the profile's `cordis.patch.yml` |
| volatile fields | 16 items (declared `.volatile()` in `Config`) | Updates the stable reference in place, and the Host re-reads it on every decision | The settings service updates the reference; the client boot gets the same set of references |
| Detail-page panel | Only the 16 items above | Takes effect immediately after saving, with no plugin reload | `remote.settings.update(ns, patch, revision)` → profile user settings |

- **Path 1** does not take part in runtime updates: `enabled`, `leadOnly`, `command`, `player`, `dndCommand`, the icon/sound/title/length/logging, and the like are all fixed at activation.
- The reference shape of **path 2** is `{ get(): T }`; `resolveOptions` dereferences it, and `createOptionSource().current()` reruns the whole table on every decision. The client side gets a reference with `get`/`getSnapshot`/`subscribe`.
- **Path 3** can write only volatile fields: the panel's `describe()` finds this plugin's namespace and uses the returned `revision` for optimistic concurrency control, retrying once on a conflict; when the profile has no settings service mounted the panel is disabled, but the heartbeat keeps running.
- **Note that “volatile” does not mean every code path reads it live**: `soundEnabled`, `volume`, `dndNotifyCompleted`, `dndNotifyBlocked`, `dndNotifyError`, `presenceWindowMs`, the result switches, and `language` (popup and panel copy) are read per call; but `delivery` snapshots `command`/`appName`/`urgency`/`timeoutMs`/`enabled` when it is created, and the enable conditions of `turn`/`presence`/`tool` (`enabled`, `leadOnly`, `watchPresence`, `tool`, `guidance`) are decided at activation too. `language` affects popups and panel copy only; the agent-facing `notify` receipt is English-only.

## 7. The presence path and the division of labor with `activityHoldMs`

1. When the page is visible, the window is focused, and the last interaction was within `activityHoldMs`, the client store computes `watching` as true.
2. One `beat()` per second: when watching is true it calls `remote.sessionStatus.mark(mainViewSessionId, { type: 'acknowledge', throughTurn: 2147483647 })`, then counts and publishes a snapshot. With no main-view Session it does not send.
3. DSH's sessionStatus service clamps `throughTurn` to that Session's `completedTurn`, and `acknowledge` does not clear manual unread marks; it then pushes `changed` frames to all followers.
4. The `follow()` loop in `presence.ts` treats only `changed` frames as a live heartbeat; `baseline` is replayed historical state and does not count; `lastSeen[String(sessionId)] = Date.now()`.
5. The `watching(session)` test: `lastSeen` exists and `Date.now() - lastSeen <= presenceWindowMs` (read live on every test). When `session` is `undefined`, or `watchPresence` was false at activation, or there is no `sessionStatus` service, it always returns false.

The division of labor between the two:

| Setting | On which side | The question it answers | Default |
| --- | --- | --- | --- |
| `activityHoldMs` | Browser only | After the last interaction, whether the page is still willing to keep reporting “watching” | 6000 ms |
| `presenceWindowMs` | Host | How fresh the latest heartbeat must be to count as “watching” | 1500 ms |

So when “the page is open but the user is only reading and has not touched the mouse for 6 seconds”, the client stops reporting after the 6th second, and the Host waits another `presenceWindowMs` (1.5 seconds) before judging the user away; to extend “reading still counts as watching”, raise `activityHoldMs` rather than setting `presenceWindowMs` far above the heartbeat interval. Conversely, switching away from or hiding the page stops the beat immediately, and the Host grants at most one more window.

## 8. Key design trade-offs

**Why the Host spawns itself instead of going through browser notifications.** The notification has to be delivered while the user is not looking at the page: the page may be closed, on another workspace, or this profile may have no Web client at all. The Host calls the system command directly, which naturally covers these cases and does not depend on browser notification permission; the cost is that each platform has to maintain a set of commands and fallback logic (see `docs/platform.md`).

**Why the client half ships as one file.** DSH's browser module loader loads one static script per package: `window.__ModuleLoader__.load({ id: 'dsh-attentive', factory })`, and the factory does `require('react')` from the module table. The source is split into `src/client/core/*` (stores and helpers) and `src/client/ui/*` (copy and components); `tsconfig.client.json` type-checks them as ESM, and `scripts/build-client-bundle.mjs` concatenates the compiled modules, strips their ESM markers, injects the generic `localizeText`/`resolveLocale` runtime, and writes the single `dist/client.js`. The final file has no runtime import/export or JSX, and components are built with `React.createElement`; there is no bundler or runtime dependency.

**Why `dist/` is not checked in.** It is only a build artifact, and committing it brings merge conflicts and the illusion that “source and artifact are out of sync”; `prepack`/`prepublishOnly` rebuild before publishing, and the npm package ships `dist/`. A profile installed by symlink from the repository must run `pnpm run build` first, or `dist/index.js` cannot be found.

**Why it is sent only at the end of a turn.** Only when the turn ends are the final result and the last assistant text available, so the `notify` tool queues the message instead of popping immediately: it does not interrupt the model's work, nor grab attention while the user is still looking at the page; each turn has only one automatic fallback, and the queue holds only one decision (a later write overwrites an earlier one). Approvals/questions are the only mid-turn exception, because then the user has to act; they consume the queue and set the mark, avoiding a repeat at the end of the turn.

**Why notification copy lives in code rather than locale files.** The Host and browser halves run in different processes with no shared locale runtime; `locale/*.json` only supplies the titles/descriptions that the DSH plugin list displays, so each module that writes text owns its bilingual table: `notify.ts` for notification copy and `src/client/ui/copy.ts` for the page. `src/i18n.types.d.ts` only defines the vocabulary (`Locale`, `Localized`, `LocalizedText`); `src/i18n.ts` only resolves a table to one language (`localizeText`) and decides the locale. The page cannot import the Host module, so `scripts/build-client-bundle.mjs` concatenates the split client modules and injects the generic resolver into `dist/client.js`; the panel's own `UI_TEXT` compiles with the client modules. Only user-visible text is bilingual; config-schema descriptions, the tool description and parameters, the guidance prompt and internal error logs stay English for developers and the model.

## 9. The connector channel (Feishu)

The Feishu channel is the second outlet of `delivery.notify`, not another kind of decision in `turn.ts`: at the end of the turn it still only decides “whether to send this notification”, and the presence gate and the master switch are also judged only once; once released, `delivery.send` first calls `sendViaConnector(message)` and then spawns the desktop notification. Both channels are asynchronous and do not wait on each other.

- **Trigger**: every notification that has already passed the master switch and the presence gate (automatic fallback, queued message, approval, and question all count) is sent one more time, as long as the per-delivery live read of `feishuSend` is true. When `feishuTarget` is empty it goes to the currently signed-in account.
- **Text**: `connectorText(title, body)` reuses the notification's two slots, one line for the title and one for the body; after `oneLine` flattens it, it is at most 2000 characters (on truncation, 1999 characters + `…`).
- **Account and command**: it looks first for the `lark-cli` inside the `@larksuite/cli` package (the one `@deepseek-ai/dsh-feishu` installs and signs in), then in `PATH`; the probe is `lark-cli auth status --verify --json` (result cached for 30 seconds, shared across concurrent callers), and the send is `lark-cli im +messages-send --text <text> --user-id <ou_…> --format json`, or `--chat-id <oc_…>`.
- **Failure isolation**: an unavailable connector, an unsigned-in account, or a failed send only records `connector-skipped` or `connector-failed`; the desktop popup still fires, and `delivery` does not reject either. The probe itself records `connector-probe`.
- **Gating order**: presence runs first inside `delivery.notify`; when it judges “watching”, neither the desktop nor Feishu sends; there is no path where “the desktop is silent but Feishu still sends”.

## 10. Boundaries and next steps

The plugin does not handle click-through from the popup, notification-center history, or deduplication across turns; the desktop side does only “show one notification” through a system command, and the Feishu side sends only text through an authorized `lark-cli`. presence also does not read system idle time, only the page heartbeat. Deduplication happens only within a single turn: the `PendingDecision` queue (the latest one) + the `announcedAt` mark (an approval/question already spoke) + the result switches.

Next: `docs/modules.md` gives each module's responsibility, interface, invariants, failure modes, and test location one by one.
