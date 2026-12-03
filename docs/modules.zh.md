# 模块技术设计

[English](/docs/modules.md) | 中文

这份文件逐个模块回答四件事：它负责什么、对外暴露什么、必须一直成立的不变式、会怎样失败，以及这些行为被哪些测试固定住。建议先读 `docs/architecture.md` 的全景，再按这里的顺序读代码：`config.ts` → `turn.ts` → `delivery.ts` → `presence.ts` → `tool.ts` → `notify.ts` → 语言/资产/文本辅助 → `connectors/feishu.ts` → `index.ts` 的接线。

约定：下面的签名取自实现，Host 实际传入的值可能更宽（`unknown`），模块内部负责收敛；所有模块都只从 `types.ts` 取 DSH 的结构类型，不静态依赖 DSH 包。

## 跨模块契约

- **依赖方向是单向的**：`index.ts` → `turn/tool/presence/delivery` → `notify/text/i18n/language/cues/icons/config` → `platform/*` → `run.ts`；`delivery` 另外依赖 `connectors/feishu.ts` 的 `connectorText`。`turn` 不 import `delivery` 的实现，只接收一个 `Notify` 函数；`delivery` 也不 import `turn`。
- **一个桌面出口**：所有 popup 与音效只经过 `delivery.notify`；`turn.ts`、`tool.ts`、`presence.ts` 都不 spawn、不碰 `node:child_process`。飞书是 `delivery.send` 内部触发的附加出口，同样不在回合逻辑里。测试因此可以用一个 `Notify` 假函数替换整条桌面投递链，再用一个假 `Connector` 观察附加通道。
- **一次决策一个快照**：`turn/end`、`observeApproval`、`observeQuestion` 和 `delivery` 的每次投递都调用 `options.current()`；volatile 字段的“最新值”只在这类快照里出现，不存在跨决策的缓存。
- **键的约定**：队列、`announcedAt`、`lastSeen` 用 `String(session.id)`；`turns` 状态用 Host 传入的 Session 对象；`notify` 入队用 `exec.agent.id`。这三者在运行时通常是同一个 id，但写入点不同。
- **文本只有一个方向**：模型产出的 Markdown 在 `plainText/oneLine/truncate` 清洗后进入 `notify`，平台层只做转义（AppleScript/PowerShell/XML），不再做文案判断。
- **日志是契约**：`debugLog` 的 `event` 名与字段被 README、测试和排障流程引用，改名前先查 `docs/development.md` 的测试表。

## `config.ts`

- **职责**：定义 39 项选项与默认值；把 loader row 的手写 `config` 容错解析成完整的 `Options`；解引用 volatile 字段；为每次决策提供最新快照；声明设置表单的 schema。
- **对外接口**：
  - `interface Options`（39 个字段）、`const DEFAULTS: Options`。
  - `resolveOptions(config: unknown): Options`。
  - `interface OptionSource { current(): Options }`、`createOptionSource(config: unknown): OptionSource`。
  - `Config: unknown`（schemastery 对象；没有 DSH 安装时为 `undefined`）。
- **关键不变式**：
  - `DEFAULTS` 既是文档又是每个字段的兜底；`resolveOptions` 以它的键集合为准，未知键直接忽略。
  - 类型规则只有三条：布尔必须严格布尔；数字必须 `Number.isFinite(value) && value >= 0`；字符串必须严格字符串。其它一律回退默认值。`null`、数组、非对象 config 等价于“全默认”。
  - `dereference(raw)`：值是对象且 `get` 是函数时，以该对象为 `this` 调用 `get()`；抛错当作 `undefined`（随后回退默认值）；没有 `get` 的对象原样返回，随后通常因类型不符回退。
  - 不做 schema 级校验：`presenceWindowMs: 20`、`language: 'fr'` 这类手写值能通过解析（前者在 presence 里是 20 ms，后者在 `resolveLocale` 里等价于 auto）。schema 的 `min/max/union` 只约束设置页写入。
  - `Config` 只声明 16 个 volatile 字段（包含 `feishuSend`、`feishuTarget`），全部带 `.default(...)` 和 `.volatile()`；没有 schemastery 时 `Config` 保持 `undefined`，激活照常。
  - `createOptionSource` 不缓存：`current()` 每次都重跑 `resolveOptions`，因此 volatile 引用被原地改写后，下一次决策立刻看到新值。
  - schemastery 通过 `createRequire(process.argv[1] ?? import.meta.url)` 从 Host 入口解析，而不是静态 import。
- **失败模式**：任何字段形状异常都退回默认值，激活不会因 config 失败；volatile 引用的 `get()` 抛错只损失该字段；没有 DSH 安装时只是没有设置表单。
- **被测在哪**：`test/notify.test.js` 的 `resolveOptions keeps defaults and ignores malformed overrides`、`resolveOptions follows live Config references...`、`createOptionSource re-reads the live fields on every call`、`debugPresence is a defaulted option and a live Host field`；`test/plugin.test.js` 的 “live” 系列（设置变更不重载）与 `switching feishuSend on applies to the next completed turn`。

## `turn.ts`

- **职责**：维护每个 Session 的回合状态（首个 prompt 作为标题回退、最后助手文本作为正文）；保存 lead 通过 `notify` 工具排队的决定；在 `turn/end` 按固定顺序做通知决策；在审批/提问中途观察并打出“已提醒”标记。
- **对外接口**：
  - `TurnState { label, detail }`。
  - `PendingDecision { skip?: true; title?; body?; level?; withSound?; seq? }`。
  - `PendingWrite { call; previous? }` —— `setPending` 返回的写入结果，带被替换的决定。
  - `TurnQueue { setPending(agentId, decision): PendingWrite; hasPending(sessionId); stepsInTurn(sessionId); takePending(sessionId); wasAnnounced(sessionId) }`。
  - `TurnTracker extends TurnQueue`，另有 `stateFor(session)`、`sessionTitleOf(session, state, active?)`、`handleEvent(session, event)`、`observeApproval(request?)`、`observeQuestion(request?)`、`forget(session)`、`clear()`。
  - `createTurnTracker({ ctx, options, record, notify })`。
- **关键不变式**：
  - `turns` 以 **Session 对象身份**为键（`Map<Session, TurnState>`），队列和标记以 `String(session.id)` 为键。Host 必须为同一 Session 传入稳定的对象，否则 `label/detail` 会分叉；测试里始终复用同一个 `session` 对象。
  - `handleEvent` 入口先检查 `activation.enabled`，再检查 `activation.leadOnly && session.header.origin === 'subagent'`；这两项在 tracker 创建时快照（即插件激活时），不随 volatile 变化。
  - `user/message`：只在 `label === ''` 时写入 `textOf(content)`；`assistant/message`：`oneLine(text) !== ''` 时覆盖 `detail`，所以永远保留最后一条非空助手文本。
  - 事件表固定为四种，其它 `event.type` 被忽略：

| `event.type` | 读取的字段 | 效果 |
| --- | --- | --- |
| `user/message` | `event.data.content` | 首个非空 prompt 存为 `state.label` |
| `assistant/message` | `event.data.message.content` | 最后一个非空文本存为 `state.detail` |
| `turn/start` | 无 | 清空该 Session 的队列与 `announcedAt` |
| `turn/end` | `event.data.reason` | 进入 `endTurn`，消费状态并清理 |

  - 审批与提问共享同一套默认槽位，但正文来源不同：

| 请求 | 默认标题 | 默认正文 | 队列 |
| --- | --- | --- | --- |
| `approval/request` | Session 标题，缺省 `FALLBACK_TITLE` | `text.approval({ tool, reason })`，空则 `text.approvalFallback` | 消费本回合决定，`skip` 被丢弃 |
| `user-questions/request` | 同上 | 第一条 `questions[0].question`，空则 `text.questionFallback` | 同上 |

  两者都把 cue 固定为 `attention`，并在 `notify` 之后对存在的 Session 调 `markAnnounced`。
  - `turn/start` 清空该 Session 的 `pending` 与 `announcedAt`；`turn/end` 由 `endTurn` 消费状态并清理。
  - `setPending` 先 `writeSeq += 1`，再把 `{...decision, seq: writeSeq}` 放入；调用方不能伪造更新的序号。同一 Session 的旧决定被覆盖（每回合只保留最新一条）。
  - `markAnnounced(id)` 记录的是**当时的 `writeSeq`**，不是刚被消费的那条决定的 `seq`；因此“审批后新写的决定”（`seq > announced`）可被区分出来，而被审批消费掉的旧决定满足 `seq <= announced`。
  - `announcedAt` 在 `turn/start`、`turn/end`、`forget`、`clear` 都会清除；`wasAnnounced` 只在当前回合内为真。
  - `sessionTitleOf` 优先 `ctx.sessionTitle.get(session)?.title`（`oneLine` 非空才用），任何异常都回退到首个 prompt；两者都截到 `labelMaxChars`。
  - `waitingOnChildren` 只看 `agent.status === 'running'` 且不是本 Session 的 agent，沿 `agent.session.header.parentSession` 向上找祖先，带 `seen` 集合防环；找到 root 即视为“lead 只是在等”。
  - `observeApproval/observeQuestion` 先检查 `enabled` 和 `notifyOnAttention`，再 `takePending`；条件不满足时**不消费**队列。两者整体包在 `try/catch` 里，观察失败绝不能破坏 Host 的 waterfall。
  - `slot(value, fallback)`：lead 的槽位先 `plainText(oneLine())`，空串用默认；审批 cue 固定 `attention`，与 lead 的 `level` 无关。
  - 审批的 reason 按当前语言取：`locale === 'zh'` 用 `displayReason.zh ?? .en ?? reason`，否则 `en ?? zh ?? reason`；正文用 `text.approval({tool, reason}) || text.approvalFallback`。提问取第一条 `questions[0].question`，空则 `questionFallback`。
- **`endTurn` 的决策顺序**（与代码一致，与文件头注释的概述顺序不同）：
  1. `active = options.current()`、`resolveLanguage` + `notificationText(locale)`、`snapshot`。
  2. 取 `queued = takePending(key)`、`announced = announcedAt.get(key)` 并删除标记；算 `autoOutcome = error | blocked | max-tokens`；清空 `state.detail`。
  3. `plan = planNotification(...)`（结果开关不满足时为 `null`）。
  4. `queued.skip && !autoOutcome` → `fallback-skipped / queued-skip`，返回。
  5. `!autoOutcome && queued !== undefined && announced !== undefined && (queued.seq ?? 0) <= announced` → `fallback-skipped / announced`，返回。
  6. `queued !== undefined && !queued.skip` → `queued-send`；`cue = autoOutcome ? plan?.sound ?? levelCue : levelCue`；`notify(..., { withSound: queued.withSound, ignorePresence: autoOutcome, dndException })`，返回。
  7. `announced !== undefined && !autoOutcome` → `fallback-skipped / announced`，返回。
  8. `plan === null` → 返回（结果开关决定静默）。
  9. `!autoOutcome && active.suppressWhileChildrenRun && waitingOnChildren(session)` → `fallback-skipped / children-running`，返回。
  10. `notify(composeNotification(plan, {}, plan.sound), { ignorePresence: autoOutcome, dndException })`。
- **勿扰例外跟着结果走**：步骤 6 和 10 传 `dndException = completed | blocked | error | undefined`（正常完成为 `completed`，阻塞回合为 `blocked`，出错为 `error`，截断/中断为 `undefined`）。`observeApproval` 与 `observeQuestion` 传 `blocked`，因为用户正是被这个请求阻塞。`delivery` 只有在对应的 `dndNotifyCompleted`/`dndNotifyBlocked`/`dndNotifyError` 开关打开时才真正放行。
- **`autoOutcome` 的例外边界**：`error/blocked/max-tokens` 会跳过 lead 的 `skip`、跳过 presence 门禁、跳过 `children-running`、跳过 `announced` 拦截；但它们仍然受自己的结果开关约束——`notifyOnError: false` 时 `plan === null`，自动兜底在步骤 8 静默。它们也仍然受勿扰约束：系统处于勿扰时，投递门会压住它们，除非对应的例外开关打开。若此时队列里有非 skip 的消息，步骤 6 会先把它发出去（cue 用 `levelCue`）。`aborted` **不是** `autoOutcome`，因此 presence、`children-running`、`skip`、`announced` 都适用。
- **`seq` 与 `announced` 的四个例子**：没有队列时被审批打标 `N`，回合末 `queued` 为 `undefined`、`announced = N` → 步骤 7 静默；队列 `seq = N` 被审批打标 `N` → 步骤 5 静默；审批后又写一条 `seq = N+1` → 步骤 5 不成立、步骤 6 发送；审批请求没有 `agent.session` 时不取队列也不打标，回合末照常。
- **失败模式**：`sessionTitle` 抛错只损失标题；观察函数从不抛；没有 `agent/session` 的审批用 `FALLBACK_TITLE` 且不消费/不打标；`turns`、`pending`、`calls`、`announcedAt` 只在 `session/disposed` 或生命周期清理时释放，长 profile 里 Session 数量决定内存上限。
- **被测在哪**：`test/plugin.test.js` 的绝大多数用例（85 项）走 `activate`/`apply` 间接覆盖：队列/槽位、重复调用回执、方案 A、presence、声音开关、children、实时字段、标题回退、提醒开关、飞书通道接线。`turn.ts` 不在 `index.ts` 的公开导出里，所以没有直接单测。

## `delivery.ts`

- **职责**：插件唯一的投递入口。一次调用完成 presence 门禁、判断勿扰是否压住整条提醒（或例外放行）、组装平台请求、spawn 通知、播放 cue、按需把同一条文本交给连接器、写 debug 日志；上层模块只组合文本，不碰进程。
- **对外接口**：
  - `type Recorder = (event: string, fields?: Record<string, unknown>) => void`。
  - `NotifyFlags { withSound?: boolean; ignorePresence?: boolean; dndException?: 'completed' | 'blocked' | 'error' }`。
  - `type Notify = (session, notification: ComposedNotification | null, flags?) => void`。
  - `Delivery { notify; dispose() }`、`createDelivery(deps)`、`createRecorder(file): Recorder`；`deps.connector?: Connector`。
- **关键不变式**：
  - `notify` 在 `initial.enabled === false` 或 `notification === null` 时直接返回；`enabled` 是创建时快照。
  - presence 门禁只在“有 session 且 `ignorePresence !== true`”时执行；被拦下记 `presence-watching`。`ignorePresence` 只由 `turn.ts` 对 `autoOutcome` 传入。
  - presence 之后，`notify` 总是调 `dndActive()` 并把真正发送推迟到探测返回。勿扰开启且没有匹配例外时记 `dnd-skipped`，整条提醒都不发——无弹窗、无 cue、无飞书副本；`dndException` 与 `dndNotifyCompleted`/`dndNotifyBlocked`/`dndNotifyError` 匹配时记 `dnd-bypassed` 并照常投递。探测失败按未开启处理（失败开放）。
  - `send` 用 `plainText` 再清一次标题，正文原样（compose 已拍平）；icon 由 `notification.sound` 选；`appName`、`urgency`、`timeoutMs` 用创建时快照。随后先调 `sendViaConnector(message)`，再 spawn 桌面通知；连接器不等待、不影响桌面路径。
  - `sendViaConnector` 每投递现读 `feishuSend` 与 `feishuTarget`；`feishuSend` 为假直接返回，`connector` 缺失记 `connector-skipped / connector not wired`。文本由 `connectorText(title, body)` 生成；连接器 Promise 的 `ok/unsupported/失败/reject` 分别记 `connector-sent`/`connector-skipped`/`connector-failed`，从不让异常逃出。
  - `send` 内部 cue 与通知并行：先 spawn 通知，再（默认）`playCueIfAllowed(notification.sound)`；这道门只现读 `soundEnabled`，关闭时记 `sound-skipped / muted`。勿扰已经在整条提醒层面判过，能走到 `send` 的通知就有资格播放 cue。`sounding` 为真时记 `sound-skipped / busy`，保证两个同时结束的回合不叠音。
  - DND 探测总是会问；2 秒缓存、并发请求共享同一个 in-flight Promise；探测失败按“未开启”处理（失败开放），只有 `probe` 非空才记 `dnd-probe-failed`。
  - 日志事件名是外部契约：`sent/failed/spawn-failed/sound-played/sound-failed/sound-spawn-failed/sound-skipped/presence-watching/dnd-probe-failed/dnd-skipped/dnd-bypassed/connector-sent/connector-skipped/connector-failed`。
  - 通知结果里 `code === undefined` 被当作“平台根本没跑起来”，记 `failed`；其它情况（包括非 0）记 `sent`，`code/signal/stderr` 原样记录。注意三个平台的 `delivered` 细节不同：Linux 在 spawn 失败时省略 `code`，macOS/Windows 会带 `code: null`，所以后两者 spawn 失败会落成 `sent`（`code: null`）——这是日志读法上需要知道的实际行为。
- **失败模式**：`backend.notify` 同步抛错 → `spawn-failed`；Promise 拒绝 → `failed`；cue 的 spawn/播放失败只影响声音；连接器不可用只记一行 `connector-skipped`，不会因此重发或静音桌面通知；日志文件不可写时 `appendFile(...).catch(() => {})` 静默吞掉。
- **被测在哪**：`test/plugin.test.js` 的发送/音效/勿扰/presence/volume/disabled 用例（含全局声音开关），加上飞书通道的 `stays off until switched on`、`also sends after the popup`、`switching feishuSend on applies to the next turn`、`configured receiver reaches connector`、`presence-silenced is not sent to Feishu`、`failed connector send leaves the popup untouched`、`unavailable connector is a skip`；`test/connector.test.js` 覆盖连接器本身。

## `presence.ts`

- **职责**：订阅 DSH 的 sessionStatus 心跳流，记录每个 Session 最近一次“页面在看”的时间，并回答 `watching(session)`。
- **对外接口**：`Presence { watching(session: Session | undefined): boolean; stop(): void }`、`createPresence(ctx, options, record)`。
- **关键不变式**：
  - `watchPresence` 是激活时快照：为 false 或没有 `sessionStatus` 服务时完全不订阅，`watching` 永远 false。
  - 只有 `frame.type === 'changed'` 且 `frame.state !== undefined` 才更新 `lastSeen`；`baseline` 是重放，不算活的心跳。
  - `watching` 每次现读 `presenceWindowMs`：`lastSeen` 存在且 `now - at <= presenceWindowMs`；`session === undefined` 永远 false。
  - 订阅通过 `AbortController` 随插件卸载 abort；`stop()` 置 `stopped`、清空 `lastSeen`。
- **失败模式**：`follow()` 抛错时记 `presence-failed` 并 `logger.warn`，presence 关闭但插件继续；`lastSeen` 不主动回收旧 Session（只在 `stop()` 清空），数量上限是见过的 Session 数。
- **被测在哪**：`test/plugin.test.js` 的新鲜/过期/其它 Session/baseline/失败/`watchPresence: false` 用例；浏览器侧的帧生产者在 `test/client.test.js`。

## `tool.ts`

- **职责**：注册 `notify` 工具；把成员的该工具摘除并加 guard；向 lead 注入常驻调用策略与“本回合还没决定”的提醒。
- **对外接口**：
  - `NOTIFY_GUIDANCE`、`DECISION_REMINDER`（英文字符串常量，示例也是英文）。
  - `registerNotifyTool(ctx, options, turns)`、`registerMemberMasks(ctx, options, record)`、`registerGuidance(ctx, options, turns)`。
  - `ToolResult { queued; skipped?; reason?; title?; body?; level?; sound?; call?; previous? }`、`ToolDefinition`。
- **关键不变式**：
  - 只有 `options.tool` 为真才注册工具。输入规则：`title` 超过 120 个码点直接抛错（`Array.from` 计数）；`body` `slice(0, 500)`；`level` 必须是 `LEVELS` 的键，否则默认 `success`；`sound !== false` 才播放；`skip: true` 优先。

| 参数 | 类型 | 规则 |
| --- | --- | --- |
| `title` | string | 最多 120 个码点，超出抛错；空则用 Session 标题 |
| `body` | string | 截到 500 字符后再 `plainText/oneLine`；空则用回合摘要 |
| `skip` | boolean | `true` 时只入队 `{ skip: true }`，不发送 |
| `level` | enum | `success`/`info`/`warning`/`error`，决定图标与 cue；未知值按 `success` |
| `sound` | boolean | 只有显式 `false` 静音；默认 `true` |

  - 入队键是 `exec.agent.id`，不是 session id；没有 `exec.agent` 时照样返回工具结果但不入队（测试里通过 `{ agent: { id: 's1' } }` 入队）。
  - 重复调用是后写覆盖：`setPending` 覆盖仍待发的决定并返回 `{ call, previous }`；工具回执写明本轮第几次调用，若替换的是消息，带上它的标题与内容（替换的是 `skip` 时单独说明）。`turn/start` 与 `turn/end` 重置调用计数。回执给模型读，固定英文。
  - 工具的 `render` 用 `tool.ts` 里的 `RECEIPT_TEXT` 输出英文回执（`queued`/`silent` 加上重复调用提示）；`notify.ts` 的弹窗文案才是双语，所以不再存在回执语言的例外。
  - 成员摘除仅在 `leadOnly` 为真时启用：`agent/created`（`{ global: true }`）对 `origin === 'subagent'` 的 agent 调 `agent.ctx.tools.restrict({ deny: ['notify'] })`；`agent/disposed` 释放对应的 disposer；激活时已存在的成员立即补摘；`ctx.tools.guard` 拒绝成员对 `notify` 的残留调用，错误码 `NOTIFY_LEAD_ONLY`。
  - 指导语只在 `guidance && tool` 时注册（任一项为 false 都没有）：`systemPrompt.section` 的 `order` 是 3200，`systemPrompt.context` 的 `order` 是 130；两者对 `origin === 'subagent'` 的 Session 返回空串。提醒在 `hasPending(session.id) || wasAnnounced(session.id)` 时返回空串，并且每四个请求才出现一次（`stepsInTurn % 4`）。
- **失败模式**：`agent.ctx` 缺失导致 `restrict` 抛错 → 记 `tool-hide-failed`，不影响激活；guard 只在工具也开启时注册；工具关闭时指导语一并消失（这是代码行为，与“guidance 独立”的直觉相反）。
- **被测在哪**：`test/plugin.test.js` 的工具入队、槽位、成员摘除、guard、指导语、提醒停止/恢复；`test/notify.test.js` 的 `NOTIFY_GUIDANCE`/`DECISION_REMINDER` 文本断言。

## `notify.ts`

- **职责**：把 `turn/end` 的 reason 变成一个默认通知计划；实现“标题 + 正文”两槽合成；定义 `LEVELS` 与 `FALLBACK_TITLE`。
- **对外接口**：`planNotification(reason, snapshot, options, text): NotificationPlan | null`、`composeNotification(planned, override, cue): ComposedNotification`、`LEVELS`、`FALLBACK_TITLE`、`NotificationText`、`LocalizedNotificationText`、`NOTIFICATION_TEXT`、`notificationText(locale)`。
- **关键不变式**：
  - 用户可见的通知文案归这个模块（只含弹窗）：`NotificationText` 是解析后的形状（字符串与格式化函数），`LocalizedNotificationText = LocalizedText<NotificationText>` 是双语表，`notificationText(locale)` 返回解析后的形状。工具回执在 `tool.ts` 里，固定英文。
  - `completed` → `notifyOnCompleted`；标题 `titleCompleted` 或 Session 标题；正文最后助手文本；cue `completed`。
  - `error` → `notifyOnError`；标题 `titleError`；正文 `clean(reason.error.message ?? snapshot.detail) || text.errorFallback`；cue `error`。
  - `blocked`/`max-tokens` → `notifyOnAttention`；标题 `titleAttention`；正文固定 `text.blocked`/`text.maxTokens`；cue `attention`。
  - `aborted` → `notifyOnAborted`；标题 `titleAttention`；正文空；cue `attention`。
  - `interrupted`、`forked`、未知 kind → `null`，永不弹。
  - 标题最终截到 120 字符，Session 标题先按 `labelMaxChars`，正文按 `detailMaxChars`；先 `plainText` 再 `oneLine`。
  - `composeNotification` 逐槽覆盖：override 的空串/缺省保留默认；标题再截 120；正文只拍平不截断（lead 的 500 字上限在工具里）；cue 优先级 `cue ?? planned?.sound ?? null`。
  - 计划标题绝不为空：为空时用 `FALLBACK_TITLE`（`'DSH'`）。
  - `LEVELS` 与资产的对应关系：`success → completed → icons/ok.png + sounds/bounce.ogg`；`info`/`warning → attention → icons/attention.png + sounds/spring.ogg`；`error → error → icons/error.png + sounds/fail.ogg`。未知 cue 走完成图标且不播放。
- **失败模式**：未知 cue 不会被当成错误：`iconFor` 回退到完成图标，`cueFor` 返回空串所以不播放；`composeNotification(null, {}, null)` 得到 `{title:'DSH', body:'', sound:null}`。兜底分支不会走到这里（步骤 8 已排除 `plan === null`），但 queued 分支可能：`autoOutcome` 且结果开关关闭时 `plan` 为 `null`，标题/正文仍可由 lead 的槽位或 `FALLBACK_TITLE` 组成。
- **被测在哪**：`test/notify.test.js` 的计划/双语/槽位/长度/资产/`LEVELS` 用例；`test/plugin.test.js` 的端到端文案断言。

## `i18n.types.d.ts`、`i18n.ts` 与 `language.ts`

- **职责**：`i18n.types.d.ts` 只定义词汇：`Locale`、`Localized<Value>`（一个值的中英两份）、`LocalizedText<Text>`（每个字段都是 `Localized` 的文本定义）。`i18n.ts` 只负责把 `LocalizedText` 表落成一种语言（`localizeText`）和决定语言（`normalizeLocale`、`resolveLocale`），不持有任何文案。`language.ts` 探测 DSH 存的语言偏好并返回 `{locale, source}`。具体文案归使用它的模块：`notify.ts` 声明 `NotificationText`、`LocalizedNotificationText`、`NOTIFICATION_TEXT` 和 `notificationText(locale)`；`src/client/ui/copy.ts` 声明 `UiCopy`、`LocalizedText<UiCopy>`、`UI_TEXT` 和 `uiText(locale)`。
- **对外接口**：`Locale`、`Localized<Value>`、`LocalizedText<Text>`、`localizeText(text, locale)`、`normalizeLocale(value)`、`resolveLocale(signals)`、`LocaleSignals`；`readLocalePreference(ctx)`、`resolveLanguage(ctx, options)`、`LocaleReading`、`ResolvedLanguage`；`NotificationText`、`LocalizedNotificationText`、`NOTIFICATION_TEXT`、`notificationText(locale)`。
- **关键不变式**：
  - 只产出 `zh`/`en`；`normalizeLocale` 只把主标签 `zh` 认成中文，`zh-CN/zh_Hant/ZH` 都是中文，其它（含 `ja`、缺失）都是英文。
  - `resolveLocale` 顺序：`override` 为 `zh`/`en` → DSH 偏好（`preference` 非空）→ `LC_ALL`/`LC_MESSAGES`/`LANG` → 英文。
  - 偏好探测顺序：`clientModules.graph().entries` 中 id 匹配 `/(?:^|-)locale$/` 的行的 `config.preference`；否则 `settings.describe()` 中 `ns === 'locale'` 的 `value.preference`；否则 none。`readLocalePreference` 不缓存，`resolveLanguage` 通过 `storedPreference` 缓存 1 秒（按 `ctx` 身份）。
  - `resolveLanguage` 每次调用重新决定 locale，所以面板改 `language` 后下一张通知就变；只有偏好读取被缓存。
  - `localizeText` 遍历表里的每个字段：字符串保持字符串，格式化函数保持函数。`LocalizedText<Text>` 让缺 `zh` 或缺 `en` 变成编译错误，取词函数也不会凭空造键。
  - 面板文案不再注入：`src/client/ui/copy.ts` 自己持有 `UI_TEXT`；`scripts/build-client-bundle.mjs` 在两次 tsc 之后拼接客户端模块，剥掉它们的 ESM import/export，只把通用的 `localizeText`/`resolveLocale` 运行时注入 `dist/client.js`，并拒绝任何残留的顶层 import/export 或重复声明。`pnpm run build` 就是两次 tsc 加这个脚本。
  - 只有用户可见文本是双语的：通知正文、面板文案、飞书文案、locale 元数据和 README/docs。config schema 的 description、`notify` 工具的 description、参数 description 与回执、guidance/reminder 提示，以及 platform/connector 内部错误日志保持英文，因为读它们的是开发者或模型，不是最终用户。
  - 偏好探测的完整顺序：

| 顺序 | 探针 | 成功条件 | `source` |
| --- | --- | --- | --- |
| 0 | 插件 `language` 设置 | `zh`/`en` 直接命中 | 不计入 `source` |
| 1 | `clientModules.graph().entries` | id 以 `locale` 结尾且 `config.preference` 非空 | `client-modules` |
| 2 | `settings.describe()` | 存在 `ns === 'locale'` 且 `value.preference` 非空 | `settings` |
| 3 | `process.env` | `LC_ALL` → `LC_MESSAGES` → `LANG` 第一个非空 | `none` |
| 4 | 兜底 | 英文 | `none` |
- **失败模式**：graph/settings 缺失、形状不对、`describe()` 抛错都当作“这一步没有答案”，继续下一步；所有探测失败时用环境变量，再不行用英文。`LocalizedText` 表的必填行都有中英两份，缺字段是编译错误，而不是少一条弹窗。
- **被测在哪**：`test/i18n.test.js`（归一化、优先级、`localizeText`、探测顺序、缓存）；`test/notify.test.js` 的文案完整性与中英措辞；`test/plugin.test.js` 的语言切换与 `auto` 跟随；`test/client.test.js` 的面板文案随语言切换。

## `cues.ts` 与 `icons.ts`

- **职责**：把配置里的音效/图标值解析成当前平台可用的绝对路径或主题名；把 cue key 映射到文件和图标。
- **对外接口**：`Cue`、`CueFiles`、`resolveSound(sound, packageDir)`、`resolveCueFiles(options, packageDir, format)`、`cueFor(cues, cue)`；`IconSet`、`resolveIcon(icon, packageDir?, dataHome?)`、`resolveIcons(options, packageDir)`、`iconFor(icons, cue)`。
- **关键不变式**：
  - 路径规则：`~/...` 展开到 home；以 `/` 开头原样；其余相对插件包目录；只有 `existsSync` 为真才返回路径，否则音效为 `''`、图标为 `''`。
  - `cueFormat === 'wav'` 时，把 `.ogg` 替换成同名 `.wav`，存在才用；否则保留原文件。
  - `resolveCueFiles`：`error` 文件缺失时回退 `attention`；完成音效缺失就是静音。
  - `resolveIcon` 对不含 `/` 的值当图标主题名：在 `$XDG_DATA_HOME` 或 `~/.local/share` 的 `icons/hicolor/<size>/apps/<name>.png` 中从大到小找；都找不到就原样返回主题名（让通知守护进程去解析）。
  - 图标集以完成图标兜底；`iconFor` 对未知 cue 返回完成图标；`cueFor` 对未知 cue 返回 `''`。
- **失败模式**：文件缺失只会让该音效/图标失效，不影响弹窗；`readdirSync` 失败时把主题名原样交出去；配置为空格视为空。
- **被测在哪**：`test/notify.test.js` 的路径/主题名/播放器/默认资产用例；`test/platform.test.js` 覆盖 `cueFormat` 与 `.wav` 选择。

## `text.ts`

- **职责**：通知文本的唯一清洗管线：从 content 块取文本、合并空白、按字符预算截断、去 Markdown。
- **对外接口**：`textOf(content: unknown): string`、`oneLine(text: unknown): string`、`truncate(text: string, max: number): string`、`plainText(text: unknown): string`。
- **关键不变式**：
  - `textOf` 只拼接 `type === 'text'` 且 `text` 是字符串的块，其它忽略。
  - `oneLine` 把控制字符替换成空格、把连续空白压成一个空格并 trim；非字符串返回空串。
  - `truncate` 用 `Array.from` 按码点计数（不切坏代理对），超限时保留前缀并加 `…`；上限至少 1。
  - `plainText` 把 `< > * _ \` # [ ]` 变成空格、逐行压缩空白、删掉空行，并去掉中英文标点两侧多余空格、中文与中文之间的空格；非字符串返回空串。
- **失败模式**：全部函数对任意输入都不抛；空输入产出空串；`plainText` 是有损的（正因如此才不会被通知守护进程当成 Markdown 渲染）。
- **被测在哪**：`test/notify.test.js` 的文本用例；`test/plugin.test.js` 的 Markdown 回复拍平用例。

## `types.ts`

- **职责**：只描述插件用到的 DSH Host API 形状，让包不依赖 DSH 包；同时提供 `optionalService(ctx, name)`。
- **关键不变式**：`PluginContext` 只声明用到的成员（`effect/on/get/logger/tools/agents/systemPrompt/fiber/inject?/settings?`）；`SessionStatusService.follow(signal)` 返回 `AsyncIterable`；`ConfigRef<T>` 就是 `{ get(): T }`；`Disposer` 是 `() => void`；`Connector` 的 `send(text, target)` 与 `DisposableConnector` 的 `dispose()` 组成附加通道契约，和平台后端一样“永不 throw、永不 reject”。
- **失败模式**：这里是类型而非运行时；`optionalService` 把 `undefined`/`null` 统一成“没有这个服务”，其余形状错误由调用方探测。
- **被测在哪**：间接由全部 Host 测试覆盖；没有独立测试。

## `connectors/feishu.ts`

- **职责**：可选的飞书附加通道。`feishuSend` 打开后，`delivery` 把已决定发送的通知文本交给它，由它找到 `lark-cli`、探测登录账号、发一条 `im +messages-send`。它只拥有“怎么发”，不决定“要不要发”。
- **对外接口**：
  - `FEISHU_CONNECTOR = 'feishu'`。
  - `parseAuthStatus(stdout): FeishuProbe`、`resolveFeishuCli(env?): string | undefined`、`sendArgs(target, text): string[]`、`connectorText(title, body): string`。
  - `FeishuProbe { ready; userId?; userName?; reason? }`。
  - `FeishuChannel extends Connector { probe(): Promise<FeishuProbe>; send(text, target): Promise<ConnectorResult>; dispose(): void }`、`createFeishuChannel(deps)`。
  - `FeishuChannelDeps { record; env?; cli?; run?; resolveCli? }`；`run`/`resolveCli`/`cli` 是可注入的测试缝。
- **关键不变式**：
  - 创建时不 spawn；第一次 `send`/`probe` 才找 CLI 和探测账号，答案缓存 30 秒；并发调用共享同一个 in-flight Promise；若缓存原因是 `lark-cli not found` 而之后 CLI 出现了，会跳过 TTL 重新探测。
  - CLI 发现顺序：`createRequire(import.meta.url).resolve('@larksuite/cli/package.json')` 同包的 `bin/lark-cli`（Windows 加 `.exe`），否则按 `PATH`/`Path` 逐目录找；只返回真实存在的文件。
  - 账号探测固定是 `lark-cli auth status --verify --json`；`parseAuthStatus` 优先 `identities.user`（`available && verified`），否则退回 `identities.bot`（`verified && openId`），都不可用返回 `ready: false`，任何形状错误都不抛。
  - 发送参数固定是 `['im', '+messages-send', '--text', text, ...address, '--format', 'json']`；`target` 以 `oc_` 开头时是 `--chat-id`，其它非空值是 `--user-id`；空 target 由 `send` 换成探测到的 `userId`，再空就失败。
  - `connectorText` 复用通知两槽：`oneLine(title)` 一行、`oneLine(body)` 一行，用 `\n` 连接，最多 2000 个字符（截断时 1999 个字符 + `…`）；空文本在 `send` 里被拒绝。
  - `send` 的失败全部变成 `ConnectorResult`：CLI 不存在 → `unsupported: true`；未登录/探测失败 → `ok: false` + `detail` 里的 reason；退出非 0 → 取 stderr（前 500 字）/spawn error/退出码作为 `detail`。
  - `record` 的写入本身包在 `try/catch` 里；`dispose()` 用 `killAll` 杀掉本通道仍持有的子进程。
- **失败模式**：任何探测或发送异常都变成 `{ ok: false, ... }`，绝不 reject；账号未登录时每 30 秒最多探一次并记为 `connector-probe`；`ConnectorResult.ok` 为真才记 `connector-sent`，`unsupported` 记 `connector-skipped`，其余记 `connector-failed`（由 `delivery` 写）。
- **被测在哪**：`test/connector.test.js`（24 项）：CLI 发现（包内/PATH/缺失）、`parseAuthStatus` 的 user/bot/畸形输入、`sendArgs` 的 chat/user/格式、`connectorText` 拍平与截断、probe 缓存与并发、send 成功/未登录/CLI 缺失/空文本/失败 detail、`dispose` 杀子进程；`test/plugin.test.js` 的飞书八例覆盖从 `delivery` 到假 `Connector` 的接线。

## `index.ts`

- **职责**：只做接线，不做决策。顺序是：解析 options → 建 option source → 选平台 backend → 定位包目录 → 解析图标/音效 → 建 recorder → 记录本次语言 → 建 presence → 建连接器 → 建 delivery → 建 turn tracker → 注册工具/成员摘除/指导语 → 订阅事件 → 关闭自动设置表单 → 注册统一 teardown。
- **对外接口**：`name = 'dsh-attentive'`、`inject = ['tools', 'agents', 'systemPrompt']`、`apply(ctx, config)`、`activate(ctx, config, deps?: ActivationDeps)`；以及为测试/npm 消费者再导出的纯函数与类型（含 `createFeishuChannel`、`parseAuthStatus`、`sendArgs`、`connectorText` 等）。
- **关键不变式**：
  - `packageDirectory()` 是 `import.meta.url` 所在目录的上一级：从 `src/index.ts` 或 `dist/index.js` 运行都指向包根，所以 `icons/ok.png`、`sounds/bounce.ogg` 的解析与运行方式无关。
  - 四个观察服务（`settings`、`sessionStatus`、`sessionTitle`、`clientModules`）都通过 `ctx.get`/`ctx.inject` 可选获取；缺失只降级，不阻断激活。
  - `configureSettingsPage` 用 `ctx.inject(['settings'], child => child.effect(() => child.settings?.configure?.({ auto: false }, fiber)))`，owner 是插件自己的 fiber；没有 settings 服务时 child 永远 pending，插件继续工作。
  - `session/event` 与 `session/disposed` 分别转给 `turns.handleEvent` / `turns.forget`；`approval/request`、`user-questions/request` 只观察后 `return next()`，不 claim。两者都用 `{ prepend: true }` 注册：Cordis 的 waterfall 在第一个不调用 `next()` 的监听器处终止，而 Web 端转发 Remote 的回答器从更早注册的位置 claim 请求，按默认顺序观察器根本不会执行。prepend 只改变观察器执行的时机，不改变谁做决定。
  - `activate` 是 `apply` 的实现；`ActivationDeps.connector` 只给测试替换通道用，Host 不传，激活自己 `createFeishuChannel({ record })` 并拥有它。
  - 生命周期 teardown 的顺序是 `delivery.dispose()` → `connector.dispose()` → `turns.clear()` → `presence.stop()`：先杀桌面子进程，再杀连接器子进程，再丢队列/状态，最后停心跳流。
- **失败模式**：可选服务异常由各自模块吞掉；`apply` 本身不 try/catch，构造阶段（backend/recorder/presence/connector）若抛错会让本次激活失败，但这些都是纯构造，不 spawn。
- **被测在哪**：`test/plugin.test.js` 的 harness 直接调用 `activate`，用假 ctx 记录 listeners/disposers，并断言设置表单策略、生命周期、所有端到端行为；`test/client.test.js` 覆盖另一半。

## 日志事件与字段

`debugLog` 非空时，`createRecorder` 往文件追加一行 JSON：`{"at": ISO 时间, "event": ..., ...fields}`。事件名与主要字段如下，测试和 README 的排障流程依赖它们：

| `event` | 主要字段 | 含义 |
| --- | --- | --- |
| `locale` | `locale`, `source` | 本次激活说的语言与偏好探针 |
| `sent` | `title`, `body`, `icon`, `code`, `signal`, `stderr` | 通知命令已执行（或至少返回了退出码） |
| `failed` | `title`, `error` | 通知从未跑起来 |
| `spawn-failed` | `error` | 同步 spawn 抛错 |
| `sound-played` | `file`, `code`, `signal` | 音效命令成功 |
| `sound-failed` | `file`, `error` | 音效命令失败或拒绝 |
| `sound-spawn-failed` | `file`, `error` | 播放器 spawn 同步抛错 |
| `sound-skipped` | `reason`（`busy`/`muted`）, `cue` | 上一首还在放，或用户关闭了全部 cue |
| `dnd-probe-failed` | `command`, 可选 `code` 或 `error` | 勿扰探测无法回答（失败开放） |
| `dnd-skipped` | `outcome`（`completed`/`blocked`/`error`/`null`） | 勿扰压住了整条提醒（截断/中断为 `null`） |
| `dnd-bypassed` | `outcome`（`completed`/`blocked`/`error`） | 对应例外开关让提醒穿过了勿扰 |
| `presence-watching` | `session` | 用户正在看，通知被 presence 拦下 |
| `connector-probe` | `connector`, `ready`, 可选 `reason` | 飞书账号探测的一次真实结果 |
| `connector-sent` | `connector`, `code`, `detail` | 飞书通道接受了一条消息 |
| `connector-skipped` | `connector`, `reason` | 通道未接线/用不了，未发送 |
| `connector-failed` | `connector`, `error` | 探测或发送失败 |
| `queued-send` | `session`, `outcome` | 投递的是 lead 排队的决定 |
| `fallback-skipped` | `reason`, `session`, `outcome` | 自动兜底被跳过；`reason` 为 `queued-skip`/`announced`/`children-running` |
| `tool-hidden` | `session` | 成员的 `notify` 已摘除 |
| `tool-hide-failed` | `session`, `error` | 摘除失败 |
| `presence-failed` | `error` | 心跳流断开或订阅失败 |

日志写入本身不阻塞：`appendFile(...).catch(() => {})`，文件不可写时静默丢弃，不会影响通知。

## 半边指针

`src/client.ts` 是浏览器半边的入口；`src/client/core/*` 放 presence store、panel store/model、连接器与值工具，`src/client/ui/*` 放面板文案、样式、控件与五组 section。构建把这些模块拼成单个 `dist/client.js`，只从 `i18n.ts` 注入通用取词器；单文件构建、store 契约和写入协议见 `docs/client.md`。`src/platform/*` 是跨平台后端，其契约、`run()` 公共逻辑和加新平台的步骤见 `docs/platform.md`。`src/connectors/feishu.ts` 只服务 Host 的附加通道，浏览器侧只通过面板开关和账号流参与。

下一份：`docs/platform.md` 讲三个平台后端的命令、参数与扩展方式。
