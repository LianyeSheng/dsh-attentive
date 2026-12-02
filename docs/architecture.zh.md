# dsh-attentive 整体架构

[English](/docs/architecture.md) | 中文

这份文件回答：这个插件由哪几个运行中的部分组成、它们之间怎样通信、一个回合从开始到弹窗经过哪些判断，以及这些结构为什么这样选。它给的是全景和取舍；单个模块的函数与不变式见 `docs/modules.md`，平台命令见 `docs/platform.md`，浏览器半边见 `docs/client.md`。

## 1. 定位与两个半边

dsh-attentive 是 presence 感知的桌面通知插件：只有用户没有正看着这个 Session 时才弹，每个回合最多提醒一次，插件自己写的文案默认双语，详情页带内置设置面板。

| 半边 | 产物 | 运行位置 | 职责 |
| --- | --- | --- | --- |
| Host | `dist/index.js` | DSH Host 进程（Node） | 订阅 `session/event`、审批与提问瀑布；决定要不要弹；spawn 通知与播放器；可选地把同一条通知交给飞书连接器；写 debug 日志 |
| Client | `dist/client.js` | DSH Web 页面（浏览器） | 判断页面是否被看着、每秒上报心跳、在插件详情页渲染设置面板 |

两个半边没有自己的 socket、共享文件或 RPC，只通过 DSH 既有服务通信：Host 读 `sessionStatus.follow()` 的 `changed` 帧，Client 调 `remote.sessionStatus.mark()`；设置面板走 `remote.settings`，写回 profile 后由 settings 服务原地更新 Host 的 volatile 字段；连接器分组的账号状态来自 `remote.connectorAccounts.watch()`。`dist/` 不进 git，只随 npm 包发布（见 `docs/development.md`）。

## 2. 运行时拓扑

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

读图要点：

- 通知和音效都由 Host 进程直接 spawn，浏览器是否打开、页面是否在前台都不影响投递。
- 心跳是反向的：页面 → `sessionStatus.mark()` → DSH 的 sessionStatus 服务 → Host 的 `follow()` 循环。Host 不信页面自报的“在看”，只信自己最近收到的帧。
- settings 是第三条链路：页面写 profile 的 settings 文档，settings 服务更新插件 row 的 volatile 引用；同一份引用既被 Host 的下一次决策读到，也被推回页面。
- 飞书是弹窗之外的**附加通道**：`feishuSend` 打开时，同一条已通过 presence 门禁的通知再交给 `lark-cli` 发一份；桌面弹窗和飞书发送互不等待，失败也互不牵连。

## 3. 一个普通回合的时序

```mermaid
sequenceDiagram
  autonumber
  participant D as DSH Host
  participant B as 浏览器 / client 半边
  participant P as 插件 Host 半边
  participant X as 通知后端 / 播放器
  participant F as 飞书连接器 / lark-cli

  D->>P: session/event: turn/start
  P->>P: startedAt = now，清空 pending 与 announcedAt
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

时序图省略了两个细节，它们在 `docs/modules.md` 里讲：`turn/start` 之前也可能收到 `user/message`（首个 prompt 就是标题回退），而 `turn/end` 的自动文案在 `planNotification` 里生成后，还要经过队列和 presence 两次筛选。

## 4. `turn/end` 的决策顺序

下面的顺序来自 `src/turn.ts` 的 `endTurn` 实现（文件头注释只是概述，不是逐步顺序）：

1. **事件入口**：`handleEvent` 先看 `activation.enabled`；`leadOnly` 为真且 `session.header.origin === 'subagent'` 时直接返回。这两项是 activation 时快照，不是 volatile。
2. **取一次设置快照**：`active = options.current()`，用 `resolveLanguage(ctx, active)` 定语言，再用 `notificationText(locale)` 取该语言的文案，算 `elapsedMs`（没有 `turn/start` 时是 `Infinity`），组装 `{label, detail, elapsedMs}`。
3. **取队列与标记**：`queued = takePending(session.id)`（取走即删除），`announced = announcedAt.get(id)` 并立即删除，因为标记只属于本回合；算 `autoOutcome = error | blocked | max-tokens`；清空 `state.detail` 与 `state.startedAt`。
4. **算默认通知**：`plan = planNotification(...)`。结果开关（`notifyOnCompleted/Error/Attention/Aborted`）不满足时它是 `null`；`completed/error/blocked/max-tokens/aborted` 各自带标题、正文和 cue。
5. **lead 明确要求静默**：`queued.skip && !autoOutcome` → 记 `fallback-skipped / queued-skip` 并返回。失败、阻塞、超长不受 `skip` 影响。
6. **已被审批/提问说过**：`!autoOutcome && queued && announced && (queued.seq ?? 0) <= announced` → 记 `fallback-skipped / announced` 并返回。比较的是写入序号：新写的决定比标记新才继续。
7. **投递 lead 的消息**：`queued && !queued.skip` → 记 `queued-send`，cue 取 `autoOutcome ? plan?.sound ?? levelCue : levelCue`，`notify(...)` 带 `ignorePresence: autoOutcome` 后返回。lead 没写的槽由 `composeNotification` 用默认值补。
8. **本回合已提醒过**：`announced && !autoOutcome` → 记 `announced` 并返回。这里覆盖“没有新队列”的情况。
9. **结果本身静默**：`plan === null` → 返回。自动文案仍受结果开关控制。
10. **太短的回合**：`!autoOutcome && elapsedMs < active.minTurnMs` → 返回。`minTurnMs` 不拦失败/阻塞/超长，也不拦排队消息（第 7 步已经返回）。
11. **lead 只是在等 worker**：`!autoOutcome && suppressWhileChildrenRun && waitingOnChildren(session)` → 记 `children-running` 并返回。
12. **兜底投递**：`notify(composeNotification(plan, {}, plan.sound), { ignorePresence: autoOutcome })`。

第 12 步之后才进入 `delivery.notify`：presence 门禁在 `delivery` 里，不在 `turn` 里；审批/提问不传 `ignorePresence`，失败类 outcome 才传。

## 5. 审批与提问：方案 A 的差别

审批（`approval/request`）和结构化提问（`user-questions/request`）是回合中途发生的，监听器是**被动观察者**：调用 `observeApproval` / `observeQuestion` 后无条件 `return next()`，从不 claim 请求，所以回答者、审批策略和原生 waterfall 都不受影响。

被动不等于靠后。两个监听器都以 `{ prepend: true }` 注册，因为 Cordis 的 waterfall 在第一个不调用 `next()` 的监听器处终止，而 Web 端转发 Remote 的回答器（它 claim 交互请求）比本插件先注册。按默认顺序，观察器根本不会执行：回答器做决定，弹窗就丢了。prepend 只改变观察器执行的时机；它仍然 `return next()`，谁做决定不变。

它们与普通回合的差别只有四点：

1. **时机**：立刻弹，不等 `turn/end`。因为这才是用户必须动手的时刻。
2. **队列被消费**：`takePending` 把本回合已排队的消息取走，用 lead 的标题/正文逐槽覆盖审批/提问的默认文案；`skip: true` 在这里被丢弃（`lead === undefined`），阻塞本身不能被“这回合不用提醒”压掉。
3. **固定 attention**：图标和音效固定为 `attention`，忽略 lead 选的 `level`。
4. **打标**：`markAnnounced(session.id)` 记录当前的 `writeSeq`。`turn/end` 第 6、8 步据此跳过自动兜底；只有“标记之后又写了新决定”（`seq > announced`）或失败/阻塞/超长才继续说话。

`notifyOnAttention: false` 时审批/提问既不弹也不消费队列，队列留给 `turn/end`。presence 仍然生效：用户正看着页面时审批也静默，心跳过期后才弹。注意实现上 `markAnnounced` 在 `notify` 之后无条件执行，即使这次 popup 被 presence 静默了；因此被静默的审批仍会让本回合的自动兜底不再弹。

## 6. 配置的三条通道

| 通道 | 覆盖字段 | 生效时机 | 写到哪里 |
| --- | --- | --- | --- |
| 插件行 `config` | 全部 37 项 | 非 volatile 的 23 项在 `apply` 时解析；改后需重载插件 | profile 的 `cordis.patch.yml` 行配置 |
| volatile 字段 | 14 项（`Config` 里声明 `.volatile()`） | 原地更新稳定引用，Host 每次决策重新读 | settings 服务更新引用；客户端 boot 拿到同一组引用 |
| 详情页面板 | 仅上述 14 项 | 保存后立即生效，不重载插件 | `remote.settings.update(ns, patch, revision)` → profile 用户设置 |

- **通道 1** 不进入运行时更新：`enabled`、`leadOnly`、`command`、`player`、`dndCommand`、图标/音效/标题/长度/日志等都在 activation 时定型。
- **通道 2** 的引用形状是 `{ get(): T }`；`resolveOptions` 负责解引用，`createOptionSource().current()` 在每次决策时重跑整张表。客户端侧拿到的是带 `get`/`getSnapshot`/`subscribe` 的引用。
- **通道 3** 只能写 volatile：面板的 `describe()` 找到本插件的 namespace，用返回的 `revision` 做乐观并发控制，冲突重试一次；profile 没挂 settings 服务时面板禁用，但心跳照跑。
- **注意“volatile”不等于每条代码路径都实时读**：`volume`、`respectDnd`、`presenceWindowMs`、结果开关、`minTurnMs`、`language`（弹窗和面板文案）是逐次读的；但 `delivery` 在创建时快照了 `command`/`appName`/`urgency`/`timeoutMs`/`enabled`，`turn`/`presence`/`tool` 的启用条件（`enabled`、`leadOnly`、`watchPresence`、`tool`、`guidance`）也在 activation 时决定。`language` 还有一个例外：`notify` 工具的 transcript 回执用 apply 时的快照，见 `docs/modules.md`。

## 7. presence 链路与 `activityHoldMs` 的分工

1. 页面可见、窗口聚焦、且最近一次交互在 `activityHoldMs` 内时，client 的 store 把 `watching` 算成真。
2. 每秒一拍 `beat()`：watching 为真就调 `remote.sessionStatus.mark(mainViewSessionId, { type: 'acknowledge', throughTurn: 2147483647 })`，然后计数、发布快照。没有 main-view Session 就不发。
3. DSH 的 sessionStatus 服务把 `throughTurn` 夹到该 Session 的 `completedTurn`，且 `acknowledge` 不清理手工未读标记；随后向所有 follower 推 `changed` 帧。
4. `presence.ts` 的 `follow()` 循环只把 `changed` 帧当成活的心跳，`baseline` 是重放的历史状态，不算；`lastSeen[String(sessionId)] = Date.now()`。
5. `watching(session)` 判定：`lastSeen` 存在且 `Date.now() - lastSeen <= presenceWindowMs`（每次判定现读）。`session` 为 `undefined`、或 `watchPresence` 在 activation 时为 false、或没有 `sessionStatus` 服务时，永远返回 false。

两者的分工：

| 设置 | 在哪一侧 | 回答的问题 | 默认 |
| --- | --- | --- | --- |
| `activityHoldMs` | 仅浏览器 | 最后一次交互之后，页面还愿不愿意继续上报“在看” | 30000 ms |
| `presenceWindowMs` | Host | 最近一次心跳要多新才算“在看” | 1500 ms |

所以“页面开着但在纯阅读、30 秒没碰鼠标”时，第 30 秒后 client 停止上报，Host 再等 `presenceWindowMs`（1.5 秒）就判为离开；想延长“阅读也算在看”，调大 `activityHoldMs`，而不是把 `presenceWindowMs` 调得比心跳间隔大很多。反过来，页面被切走/隐藏会立刻停拍，Host 最多再宽限一个窗口。

## 8. 关键设计取舍

**为什么 Host 自己 spawn，而不是走浏览器通知。** 通知必须在“用户不在看页面”时仍然送达：页面可能已关闭、在别的 workspace、或这个 profile 根本没有 Web 客户端。Host 直接调系统命令，天然覆盖这些情况，也不依赖浏览器通知权限；代价是每个平台要维护一套命令与降级逻辑（见 `docs/platform.md`）。

**为什么 client 半边是单文件。** DSH 的浏览器模块加载器按包加载一个静态脚本：`window.__ModuleLoader__.load({ id: 'dsh-attentive', factory })`，工厂从模块表 `require('react')`。因此 `src/client.ts` 不能有运行时 import/export/JSX，组件用 `React.createElement` 搭。共享类型的 type-only import 在编译时被擦除；构建脚本只注入通用的 `localizeText`/`resolveLocale` 运行时并剥掉模块标记，所以面板文案留在 `client.ts`，`dist/client.js` 仍是 classic script。`tsconfig.client.json` 单独编译，`dist/client.js` 就是发布物本身，不需要额外打包器或运行时依赖。

**为什么 `dist/` 不入库。** 它只是构建产物，提交它会带来合并冲突和“源码与产物不同步”的假象；`prepack`/`prepublishOnly` 在发布前重建，npm 包自带 `dist/`。从仓库软链安装的 profile 必须先 `pnpm run build`，否则找不到 `dist/index.js`。

**为什么回合末才发。** 回合结束才有最终结果和最后一条助手文本，`notify` 工具因此把消息排队而不是立刻弹：不打断模型工作，也不在用户还看着页面时抢注意力；同一回合只有一次自动兜底，队列里也只有一个决定（后写覆盖先写）。审批/提问是唯一的中途例外，因为那时用户必须行动；它消费队列并打标，避免回合末重复。

**为什么通知文案在代码里而不是 locale 文件。** Host 和浏览器两个半边运行在不同进程，没有共享的 locale 运行时；`locale/*.json` 只供 DSH 插件列表显示标题/描述，所以写文案的模块各自持有双语表：通知文案在 `notify.ts`，面板文案在 `client.ts`。`src/i18n.types.d.ts` 只定义词汇（`Locale`、`Localized`、`LocalizedText`）；`src/i18n.ts` 只负责把一张表落成一种语言（`localizeText`）和决定语言。页面运行时不能 import Host 模块，所以 `scripts/build-client-copy.mjs` 把通用取词器复制进 `dist/client.js`；面板自己的 `UI_TEXT` 随它一起编译。只有用户可见文本是双语的；config schema 的 description、工具的 description 与参数、guidance 提示和内部错误日志按设计保持英文，供开发者和模型阅读。

## 9. 连接器通道（飞书）

飞书通道是 `delivery.notify` 的第二条出口，不是 `turn.ts` 的另一种决策：回合末仍然只决定“这条通知要不要发”，presence 门禁和主开关也只判一次；放行之后，`delivery.send` 先调 `sendViaConnector(message)`，再 spawn 桌面通知。两条通道都是异步的，互不等待。

- **触发**：每一条已经通过主开关和 presence 门的通知（自动兜底、排队消息、审批、提问都算）都会额外发一份，只要 per-delivery 现读的 `feishuSend` 为真。`feishuTarget` 为空时发给当前登录账号。
- **文本**：`connectorText(title, body)` 复用通知的两个槽，标题一行、正文一行，`oneLine` 拍平后最多 2000 个字符（截断时 1999 个字符 + `…`）。
- **账号与命令**：优先找 `@larksuite/cli` 包内的 `lark-cli`（`@deepseek-ai/dsh-feishu` 安装并登录的那一份），其次 `PATH`；探测是 `lark-cli auth status --verify --json`（结果缓存 30 秒，并发共享），发送是 `lark-cli im +messages-send --text <text> --user-id <ou_…> --format json`，或 `--chat-id <oc_…>`。
- **失败隔离**：连接器不可用/未登录/发送失败只记 `connector-skipped` 或 `connector-failed`；桌面弹窗照发，`delivery` 也不会 reject。探测本身记 `connector-probe`。
- **门控顺序**：presence 在 `delivery.notify` 里先执行，被判定“正在看”时桌面和飞书都不发；不存在“桌面静默但飞书照发”的路径。

## 10. 边界与下一步

插件不处理弹窗点击回跳、通知中心历史、跨回合去重；桌面侧只通过系统命令“显示一条通知”，飞书侧只通过已授权的 `lark-cli` 发文本。presence 也不读系统空闲时间，只看页面心跳。去重只发生在单个回合内：`PendingDecision` 队列（最新一条）+ `announcedAt` 标记（审批/提问说过）+ 结果开关。

下一份：`docs/modules.md` 逐个模块给出职责、接口、不变式、失败模式与测试位置。
