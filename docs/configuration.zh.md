# 配置参考

[English](/docs/configuration.md) | 中文

这份文件回答：插件有哪些配置项、默认值是什么、哪些能在详情页直接改、volatile 到底意味着什么，以及常见目标该改哪几个键。所有默认值以 `src/config.ts` 的 `DEFAULTS` 为准；写完后务必对照该对象核对一次。

## 1. 解析规则

- 所有键都可省略；插件行 `config` 里未知的键被忽略，类型不对的值退回默认值，激活不会因为一行配置失败。
- 只做三种类型检查：布尔、有限非负数字、字符串。**不做** schema 的 `min/max/union` 校验；`presenceWindowMs: 20`、`volume: 2`、`language: 'fr'` 都能通过解析，由使用方分别解释。
- `config` 为 `null`、数组或非对象时等价于全默认。
- 详细实现与失败模式见 `docs/modules.md` 的 `config.ts` 一节。

## 2. 完整 39 项

「volatile」= 字段在 `Config` 里声明 `.volatile()`，稳定引用原地更新；「面板」= 详情页四组控件里可改。两者恰好是同一组 16 项。

| 键 | 默认值 | 说明 | volatile | 面板 |
| --- | --- | --- | --- | --- |
| `enabled` | `true` | 总开关；关掉后不弹也不响。activation 时生效 | 否 | 不可 |
| `notifyOnCompleted` | `true` | 正常结束的自动兜底是否通知；排队消息不受它限制 | 是 | 可 |
| `notifyOnError` | `true` | 报错的自动兜底是否通知 | 是 | 可 |
| `notifyOnAttention` | `true` | `blocked`/`max-tokens`、审批、提问是否通知；置 false 时审批/提问也不消费队列 | 是 | 可 |
| `notifyOnAborted` | `false` | 手动中断（`aborted`）是否通知；该 outcome 的正文为空 | 是 | 可 |
| `leadOnly` | `true` | 只允许 lead 通知：成员回合跳过、工具从成员工具栏摘除、guard 拦截 | 否 | 不可 |
| `command` | `notify-send` | 仅 Linux：通知可执行文件（名字或绝对路径，不接受参数） | 否 | 不可 |
| `appName` | `DeepSeek Harness` | 应用名；Linux `-a`，macOS `subtitle`，Windows 忽略 | 否 | 不可 |
| `urgency` | `normal` | 仅 Linux：`low`/`normal`/`critical`，原样交给 `notify-send -u` | 否 | 不可 |
| `timeoutMs` | `8000` | Linux `-t` 的毫秒数；Windows 只用于托盘气泡；macOS 忽略 | 否 | 不可 |
| `titleCompleted` | `''` | 固定完成标题；空 = 用 Session 标题 | 否 | 不可 |
| `titleError` | `''` | 固定报错标题；空 = 用 Session 标题 | 否 | 不可 |
| `titleAttention` | `''` | 固定阻塞/超长/中断标题；审批/提问不用它 | 否 | 不可 |
| `icon` | `icons/ok.png` | 仅 Linux：完成图标；相对插件包目录，或绝对路径/`~/`/主题名 | 否 | 不可 |
| `iconError` | `icons/error.png` | 仅 Linux：报错图标；解析失败退回 `icon` | 否 | 不可 |
| `iconAttention` | `icons/attention.png` | 仅 Linux：等待/阻塞图标；解析失败退回 `icon` | 否 | 不可 |
| `sound` | `sounds/bounce.ogg` | 完成音效；空或文件缺失 = 静音 | 否 | 不可 |
| `soundAttention` | `sounds/spring.ogg` | 等待/阻塞/审批/提问音效 | 否 | 不可 |
| `soundError` | `sounds/fail.ogg` | 报错音效；空或缺失退回 `soundAttention` | 否 | 不可 |
| `soundEnabled` | `true` | 全局提醒音开关；关闭后所有 cue 都不播，弹窗、未读标记和飞书副本照常 | 是 | 可 |
| `volume` | `0.85` | 0–1；Linux/macOS 映射到播放器，Windows 忽略；详情页显示 0–100% | 是 | 可 |
| `player` | `''` | 仅 Linux：播放器命令；空则探测 `paplay`/`pw-play`/`ffplay`/`mpv`/`aplay` | 否 | 不可 |
| `respectDnd` | `true` | 勿扰时整条提醒都不发：无弹窗、无提示音、无飞书副本；false 则完全不探测勿扰 | 是 | 可 |
| `dndNotifyBlocked` | `false` | 勿扰时仍发阻塞回合，以及阻塞中的审批/提问请求 | 是 | 可 |
| `dndNotifyError` | `false` | 勿扰时仍发出错回合 | 是 | 可 |
| `dndCommand` | `''` | 仅 Linux：替换勿扰探测**可执行文件**；空用内置 quickshell 探测 | 否 | 不可 |
| `feishuSend` | `false` | 打开后，每条已决定发送的通知再通过飞书连接器发一份；桌面与飞书互不影响 | 是 | 可 |
| `feishuTarget` | `''` | 飞书接收者：`oc_…` 群聊、`ou_…` 用户，空 = 发给当前登录账号本人 | 是 | 可 |
| `tool` | `true` | 是否注册 `notify` 工具；关掉时指导语也一起消失（见提示词） | 否 | 不可 |
| `guidance` | `true` | 是否注入常驻调用策略和每回合决策提醒；还要求 `tool: true` | 否 | 不可 |
| `watchPresence` | `true` | 是否订阅并应用 presence；false 时心跳流不订阅，通知永不被 presence 拦 | 否 | 不可 |
| `suppressWhileChildrenRun` | `true` | 回合结束时若还有子代在跑，自动兜底静音；排队消息照发 | 是 | 可 |
| `presenceWindowMs` | `1500` | Host 心跳有效期（毫秒）；客户端每 1 秒上报一次 | 是 | 可 |
| `activityHoldMs` | `6000` | 浏览器活动保持窗口（毫秒）；Host 不读，客户端每拍现读 | 是 | 可 |
| `debugPresence` | `false` | 仅页面：详情页开发者区显示实时心跳判定；Host 不读 | 是 | 可 |
| `labelMaxChars` | `40` | Session 标题（含首个 prompt 回退）最多保留多少字 | 否 | 不可 |
| `detailMaxChars` | `180` | 自动正文、错误信息、问题、审批原因的截断长度；固定的阻塞/超长文案本身很短，不经过它 | 否 | 不可 |
| `debugLog` | `''` | 非空时每个事件追加一行 JSON；空 = 不写 | 否 | 不可 |
| `language` | `auto` | 插件自己写的文字语言：`auto` 跟 DSH，`zh`/`en` 强压 | 是 | 可 |

## 3. volatile 语义

16 个 volatile 字段是：`presenceWindowMs`、`activityHoldMs`、`debugPresence`、`notifyOnCompleted`、`notifyOnError`、`notifyOnAttention`、`notifyOnAborted`、`soundEnabled`、`respectDnd`、`dndNotifyBlocked`、`dndNotifyError`、`suppressWhileChildrenRun`、`volume`、`feishuSend`、`feishuTarget`、`language`。

- **为什么只有这 16 个能面板改**：浏览器 boot 只同步顶层 volatile 字段，面板能读到的 schema 也只覆盖它们；非 volatile 值在加载时就是普通值，没有可以原地更新的引用。要让面板改一个字段，先把它在 `Config` 里声明 `.volatile()`，再把它加进面板控件（见 `docs/development.md`）。
- **写了为什么立刻生效**：settings 服务把新值写进 profile 的 settings 文档并更新插件 row 的 volatile 引用；Host 每次决策 `options.current()` 重新解引用，客户端收到推送的 `SyncedConfigRef`。既不需要重载插件，也不需要刷新页面。
- **写了为什么有时像没生效**：不是 volatile 的字段（`enabled`、`command`、`icon*`、`debugLog` 等）在 activation 时定型，改配置后要重载插件；`enabled` 虽然总开关但不在 `Config` 里，面板根本没有这个控件。`watchPresence`、`leadOnly`、`tool`、`guidance` 也是 activation 时决定。
- **给 agent 看的文字固定英文**：`notify` 工具的 transcript 回执是给模型读的，不是给用户的，所以固定英文、不跟随 `language`；改语言只影响弹窗和面板文案。
- **schema 只管面板写入**：`presenceWindowMs` 的 `min(1000).max(60000)`、`activityHoldMs` 的 `min(3000).max(600000)`、`language` 的 union 是设置表单的约束；手写 `config` 绕过它们，只受 `resolveOptions` 的有限非负数字检查。

## 4. 连接器通道（`feishuSend` / `feishuTarget`）

`feishuSend: true` 时，每条**已经通过 presence 与勿扰门禁**的通知会额外交给飞书通道：桌面弹窗照发，飞书再发一份。两条通道互不等待，飞书失败只写 `connector-failed`/`connector-skipped` 日志，不影响桌面。`feishuTarget` 为空时发给 `lark-cli auth status` 探测到的登录账号；`oc_…` 是群聊，`ou_…` 或其它非空值是用户 open id。

- 通道使用 `@deepseek-ai/dsh-feishu` 已安装并登录的 `lark-cli`；账号探测 30 秒缓存，首次发送时才探测。机器上没有 CLI 或没有登录不会让插件报错，只会跳过。
- 详情页面板的「连接器」分组只在当前 DSH 有 `connectorAccounts` 服务、飞书连接器已安装且 `phase === 'connected'` 时让开关可动；直接在 `config` 里写 `feishuSend: true` 会绕过这个界面门控，Host 仍会尝试发送并如实记日志。

## 5. `presenceWindowMs` 与 `activityHoldMs`

| 项 | schema 范围 | 面板导轨 | 谁读 |
| --- | --- | --- | --- |
| `presenceWindowMs` | 1000–60000 ms | 1–10 秒，step 0.5 | Host 每次 `watching()` 判定 |
| `activityHoldMs` | 3000–600000 ms | 3–600 秒，step 1 | 客户端每拍 `compute()` |

`presenceWindowMs` 的 schema 上限是 60 秒，但面板默认导轨只到 10 秒。这不是两套真相，而是同一字段的两个不同约束：

- 面板的 `uiFromStored` 只夹最小值、不夹最大值；行的 `max` 用 `Math.max(导轨上限, 当前值)`，所以配置文件里写成 30 秒时，页面会显示 30 秒并把导轨扩到 30 秒。
- 但从默认 1.5 秒出发，拖动最多只能到 10 秒；要设 10 秒以上只能改插件行 `config`（改的是 volatile 字段，重载一次后生效），之后面板会如实显示并允许往下拖。
- 为什么默认这么窄：1 秒心跳 + 1.5 秒默认窗口是常用区间，更长的 Host 容忍窗口更适合写在配置里当一次性设置。读文档时不要把 schema 上限当成面板能拖到的范围。

`activityHoldMs` 是“页面自己还愿不愿意上报”，`presenceWindowMs` 是“Host 还愿不愿意相信上一次上报”。前者过期后客户端停拍，后者过期后 Host 判离开；两者不要混用。

## 6. 常见组合

**只看错误和需要我处理的事**

```yaml
notifyOnCompleted: false
notifyOnError: true
notifyOnAttention: true
notifyOnAborted: false
```

正常结束不再自动弹；lead 仍可通过 `notify` 工具主动说话（排队消息不受 `notifyOnCompleted` 限制）。

**离开一分钟以上才叫我**

```yaml
activityHoldMs: 60000
```

注意改的是 `activityHoldMs`，不是 `presenceWindowMs`。前者让页面在最后一次交互后继续上报一分钟；后者只决定 Host 容忍多久的静默心跳，调大它会让“页面已经关了”也更久才判离开。

**纯阅读时不要被弹窗打断**

```yaml
activityHoldMs: 300000
```

五分钟不碰鼠标也算在看。反过来，`watchPresence: false` 不是“不要弹”，而是“完全不判断、永远弹”，别用反。

**只要弹窗、不要声音**

```yaml
soundEnabled: false
```

`soundEnabled: false` 只关掉所有 cue，弹窗、未读标记和飞书副本照常；勿扰仍要探测，因为它门控整条提醒。`respectDnd: true` 时系统一进勿扰就压掉弹窗、cue 和飞书副本，`dndNotifyBlocked` / `dndNotifyError` 再把阻塞回合和出错回合（含阻塞中的审批/提问）单独放回来。`volume: 0` 仍会 spawn 播放器，空路径才是真的不 spawn；`soundError` 为空时会回退 `soundAttention`。

**离开电脑也想收到**：`feishuSend: true`、`feishuTarget: ''`；先确认飞书连接器已授权，接收者留空就发给登录账号本人。

**调试 presence**

```yaml
debugLog: /tmp/dsh-attentive.log
debugPresence: true
```

前者让 Host 每个决策写一行 JSON（事件表见 `docs/modules.md`），后者在详情页开发者区显示实时判定；两个可以独立使用。

## 7. 生效方式速查

| 改动 | 生效方式 |
| --- | --- |
| 面板里的 16 项 | 立即，不重载插件、不刷新页面 |
| 直接改插件行 `config` | 重载插件后生效；若改的是 16 个 volatile 字段且经 settings 服务写入，则原地生效 |
| 其余 23 项 | 重载插件后生效；其中 `command`/`player`/`dndCommand`/`icon*`/`sound*` 等资产类在重载后的下一次投递时用新值 |
| `enabled: false` | 重载后完全不弹；重新启用也要重载 |

下一份：`docs/development.md` 给出构建、测试、扩展和发布流程。
