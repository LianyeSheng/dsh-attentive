# 浏览器半边

[English](/docs/client.md) | 中文

这份文件回答：浏览器半边的源码怎样拆成 `src/client/core/` 与 `src/client/ui/`、构建怎样把它们拼成单个 `dist/client.js` 静态脚本、它怎样通过 DSH 的模块加载器注册、presence store 的契约是什么、详情页五组控件怎样读写设置、连接器分组的门控怎样工作，以及没有 settings 服务时它退化成什么。Host 侧的决策见 `docs/architecture.md` 与 `docs/modules.md`。

## 1. 源码布局与单文件构建

`package.json` 声明 `dsh.client = { platform: 'web', immediately: true }`，`exports['./client']` 指向 `dist/client.js`。这个文件由浏览器模块加载器当静态脚本加载，约定是：

- **源码拆分，构建产出单文件**。`tsconfig.client.json` 用 `module: ESNext`、`lib: DOM`、`types: []` 和 `strict: true` 编译 `src/client.ts` 与 `src/client/**/*.ts`；`tsconfig.json` 排除 `src/client/**`，Host 构建看不到这些模块。`scripts/build-client-bundle.mjs` 按依赖顺序拼接编译后的模块，剥掉顶层 `import`/`export`（type-only import 已被 tsc 擦除），把 `dist/i18n.js` 的通用 `localizeText`/`resolveLocale` 运行时注入顶部，写出唯一的 `dist/client.js`，并删除中间目录 `dist/client/`。构建会拒绝任何残留的顶层 import/export 或重复顶层声明，所以最终文件仍是没有运行时 import/export、没有 JSX 的 classic script。`pnpm run build` 就是两次 tsc 加这个脚本。
- **源码布局**。`src/client.ts` 是入口（`window.__ModuleLoader__.load`、`apply`、心跳监听、面板订阅和 slot 注册）；`src/client/core/` 放 `constants`、`types`、`helpers`、`connectors`、`presence`、`panel-model`（快照、滑杆、兜底值和单位换算）和 `panel`（设置 store 与连接器账号流）；`src/client/ui/` 放 `copy`、`styles`、`controls`（共享行、开关与滑杆）、`section`（编排器）和 `sections/{settings,connectors,notifications,dnd,developer}`。`Window` 扩写在 `core/types.ts`。
- 模块体执行时立刻调用 `window.__ModuleLoader__.load`：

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

- `id` 是包名（`PACKAGE = 'dsh-attentive'`），也是模块表里的条目名；`factory(require)` 只向模块表要 `react`，组件全部用 `React.createElement` 构造。
- 返回的对象有三个成员：`inject`、`apply(ctx, config?)` 和给测试用的 `internals: { resolveLocale, createPresenceStore, UI_TEXT, uiText }`。静态模块没有 export，`internals` 是单测触达纯函数的唯一入口；这里的 `UI_TEXT` 是 `src/client/ui/copy.ts` 持有的面板表。
- `inject` 是 `['remote', 'remote.sessionStatus', 'sessions', 'slots', 'locale']`。`remote.settings` **不在这里**：它是可选依赖，经 `ctx.get('remote.settings')` 或 `ctx.remote.settings` 探测，缺失只让面板禁用，心跳照常。
- `config` 是 DSH 同步过来的浏览器配置：一个 Proxy，每个顶层 **volatile** 字段按需返回 `SyncedConfigRef`（有 `get`/`getSnapshot`/`subscribe`），Host 推送新值时原地更新并通知订阅者。非 volatile 字段不会出现在这里。
- 整个 bundle 在页面加载时求值一次；测试必须先安装 `window`/`document`，再动态 import `dist/client.js`。

## 2. presence store 的契约

`createPresenceStore({ holdMs, report })` 是一个给 `useSyncExternalStore` 用的外部 store：

| 成员 | 签名 | 行为 |
| --- | --- | --- |
| `getSnapshot` | `() => PresenceSnapshot` | 返回稳定对象；只有发布时才换新对象 |
| `subscribe` | `(listener) => () => void` | 增删监听器；返回 disposer |
| `touch` | `() => void` | 只更新 `lastActivityAt`，不通知；下一拍 `beat()` 才发布 |
| `wake` | `() => void` | 重读 visible/focused；两者都为真时把 `lastActivityAt` 设为现在；立即发布 |
| `beat` | `() => void` | 计算当前快照；watching 时先 `report()`，再累加 `beats`/`lastBeatAt` 并发布 |
| `dispose` | `() => void` | 清空监听器；定时器和 DOM 监听器由调用方清理 |

快照字段：

| 字段 | 含义 |
| --- | --- |
| `watching` | `visible && focused && now - lastActivityAt <= holdMs`，与心跳上报条件完全同一条 |
| `visible` | `document.visibilityState === 'visible'` |
| `focused` | `document.hasFocus()`；没有该函数时为 false |
| `lastActivityAt` | 最后一次交互（或 wake）的时钟读数 |
| `holdMs` | 本拍现读的 `activityHoldMs`；配置改动下一拍可见 |
| `beats` | 本次激活累计上报次数（watching 时每拍 +1） |
| `lastBeatAt` | 最后一次上报的时钟读数 |
| `now` | 本快照的时钟读数 |

关键点：

- `document.hasFocus()` 在每次 `compute` 里现读，不缓存；切到另一个窗口后即使文档仍持有焦点，`visible/focused` 组合也会让心跳停。
- `holdMs` 来自 `config.activityHoldMs` 引用，读不到或不是数字时用 `6000`；因此详情页拖动“离开间隔”不需要重载页面。
- `touch()` 故意不发布：`pointermove` 一秒能来几十次，发布交给下一拍。
- `beat()` 里 `report()` 抛错被吞掉，`beats` 仍然加一；`report()` 找不到 main-view Session 时什么也不做，但计数照样增加。
- `dispose()` 只断开订阅者，不碰 `setInterval` 和事件监听器——它们由 `apply` 里的 effect 负责。

## 3. 心跳与活动门控

`apply` 里的第一个 `ctx.effect` 负责计时器和 DOM 事件：

- `const BEAT_MS = 1000`，`setInterval(() => presence.beat(), BEAT_MS)`；Host 的 `presenceWindowMs` 默认 1500 ms 就是按 1 秒心跳留的余量。
- 事件清单（与代码逐一对应）：

| 事件 | target | 选项 | 动作 |
| --- | --- | --- | --- |
| `pointermove` | `window` | `{ passive: true }` | `touch` |
| `pointerdown` | `window` | `{ passive: true }` | `touch` |
| `wheel` | `window` | `{ passive: true }` | `touch` |
| `keydown` | `window` | `{ passive: true }` | `touch` |
| `touchstart` | `window` | `{ passive: true }` | `touch` |
| `scroll` | `window` | `{ passive: true, capture: true }` | `touch`（捕获，滚动容器里的滚动也能看到） |
| `focus` | `window` | 默认 | `wake` |
| `visibilitychange` | `document` | 默认 | `wake` |

- 清理函数用同样的 `(type, listener, options)` 移除监听器，再 `clearInterval`，最后 `presence.dispose()`；`capture` 必须一致，否则移除不掉。
- 每拍上报的对象是主视图保留的 Session：遍历 `ctx.sessions.list.getSnapshot().byId`，取第一个 `retainedBy.mainView > 0` 的行；没有就只计数不上报。
- 上报调用 `ctx.remote.sessionStatus.mark(id, { type: 'acknowledge', throughTurn: 2147483647 })`，Promise 的拒绝被 `.catch(() => {})` 吞掉。`throughTurn` 用 `INT32_MAX` 表示“一直到最新”；Host 会把它夹到该 Session 的 `completedTurn`，且 `acknowledge` 不会清掉手工未读标记。
- 页面隐藏/失焦时不再有 `watching` 的拍，Host 在 `presenceWindowMs` 过期后判为离开；用户只是停止交互时，`activityHoldMs` 到期后 client 主动停拍，Host 同样在一个窗口后判离开。

## 4. 详情页面板

面板注册在 `plugins.detail.section`：

```js
ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
  name: 'plugins.detail.section',
  id: 'dsh-attentive:settings',
  order: 40,
  label: () => uiText(uiLocale()).settingsTitle,
}, Section))
```

- `subject` 由页面传入；`Section` 只在 `subject.pkg?.name === 'dsh-attentive'` 时渲染，其它插件的页返回 `null`。bundle 页和 row 页都会命中（两者都带 `pkg`），`subject.kind` 不做限制。
- 组件用 `React.useSyncExternalStore(panel.subscribe, panel.getSnapshot)` 取整份 `PanelSnapshot`；首次渲染到本插件页面时 `panel.begin()` 才发起 `describe()`（别人不会为这个页面付一次序列化成本）。
- 五组 section，顺序固定：

| section | 字段 | 控件 |
| --- | --- | --- |
| 设置 | `language` | 三段按钮 `auto`/`zh`/`en` |
| 设置 | `activityHoldMs`、`presenceWindowMs` | 两个 range 滑块，显示单位都是秒 |
| 设置 | `volume` | 百分比滑块；右侧的喇叭按钮开关 `soundEnabled`，静音时滑块禁用 |
| 连接器 | `feishuSend`、`feishuTarget` | 飞书提醒开关；开关打开且连接器可用时才显示接收者输入框 |
| 通知 | `notifyOnCompleted`、`notifyOnError`、`notifyOnAttention`、`notifyOnAborted`、`suppressWhileChildrenRun` | 五个开关，顺序即数组顺序 |
| 勿扰时通知 | `dndNotifyCompleted`、`dndNotifyBlocked`、`dndNotifyError` | 三个开关，顺序即数组顺序 |
| 开发者 | `debugPresence` | 开关；打开后才渲染下面的实时状态行 |

- 滑块拖动时只改本地 `drag` 快照，读数跟着动；原生 `change`（松手）才 `commit` 并按单位换算回存储值。React 的 `onChange` 对 range 走的是 `input` 流，**不能**用来写，否则每拖一像素就发一次 Remote 写入；所以用 ref 挂原生监听器。
- 音量行右侧的喇叭按钮是开关（`aria-pressed` 反映 `soundEnabled`）：它直接写 `soundEnabled`，字段为 false 时滑块禁用，避免误改音量。旧 schema 没有这个字段时按钮禁用，滑块保持原来的始终可用状态。
- `uiFromStored` 把毫秒换成秒（或 0..1 换成百分比），`storedFromUi` 换回去；`presenceWindowMs` 的导轨默认 1–10 秒，但行会把自己的 `max` 扩到当前值，既有的 30 秒会如实显示（见 `docs/configuration.md` 对 schema 上限的解释）。
- 开关的 `checked` 由 `asChecked` 宽松解析（布尔、`'true'`/`'on'`/`'1'`、数字 `1`）；语言分段按钮的选中值来自 `panel.display('language')`。
- 每个字段的启用条件是 `status === 'ready' && writable && fields` 里存在该键；不满足时控件 `disabled`，开关额外带 `title="这个 profile 里改不了这个字段"`。写失败时该行下方显示 `没保存成功：<reason>`。
- 调试指示器只在 `debugPresence` 为真时出现：眼睛图标 + `正在看/没在看` + 最近交互秒数/隐藏原因 + 已上报计数。它和心跳读同一份 presence 快照；Host 收到的是同一判定下的 `mark`，没有 main-view Session 时只显示、不上报。
- 所有可交互控件带 `data-notify-field`，行带 `data-notify-row`，section 带 `data-notify-section`，语言按钮带 `data-notify-choice`，指示器带 `data-notify-presence`；测试靠这些属性定位，不依赖文案。
- UI 语言由注入的 `resolveLocale({ override: panel.display('language'), preference: ctx.locale.getLocale()?.active })` 决定：插件自己的 `language` 设置优先，否则跟 DSH 界面；只有主标签 `zh` 是中文，其它一律英文。`ctx.locale.subscribe` 与 config 引用订阅都会触发 `panel.bump()` 重绘。

## 5. settings 写入协议

面板的写路径只有 `ctx.remote.settings`：

1. **发现服务**：`settingsRemoteOf(ctx)` 先看 `ctx.get('remote.settings')`，再看 `ctx.remote.settings`；都没有时 `status = 'unavailable'`，所有控件禁用并显示“这个 profile 没有启用设置服务，改不了”，心跳不受影响。
2. **读命名空间**：`begin()` 调一次 `describe()`；`unwrap` 同时接受裸值、`{ ok: true, value }`、`{ ok: false, error }` 三种形状，失败时抛带 `code` 的 Error。
3. **挑本插件行**：先找 schema 里同时有 `debugPresence` 和 `activityHoldMs` 的 namespace，否则退回 `ns` 以 `dsh-attentive` 结尾的行。命中的 `ns`、`revision`、`schema`、`value`、`answer.writable !== false` 一起进快照。schema 解析支持 `{ uid, refs }` 包装和 `{ dict }` / `{ properties }` 的扁平形状，字段默认值从 `meta.default` 取。
4. **写入**：`write(field, value)` 要求 `status === 'ready'`、可写、`ns` 非空；先乐观写入 `pending[field]`，然后 `update(ns, { [field]: value }, revision)`。成功时用应答里的 namespace 视图 `confirm`：更新 `revision`、合并 `value`、写入刚写的字段，清掉 `pending/drag/errors`。
5. **冲突重试**：错误码是 `settings/conflict` 或 `settings-conflict`，或 message 匹配 `/settings?[-_/]?conflict/i` 时，`load(true)` 静默重读一次拿新 revision，然后**只重试一次**；再次失败走普通失败路径。静默重读保留当前控件状态，避免闪一下全禁用。
6. **降级**：其它错误把 message 写进 `errors[field]`，行下方显示；值仍展示 `pending` 里的乐观值，直到刷新或下次读。没有 `remote.settings`、找不到 namespace、`describe` 抛错都归为 `unavailable`；`answer.writable === false` 时状态仍是 `ready`，但所有字段不可写。两种情况的界面提示相同：顶部显示“这个 profile 没有启用设置服务，改不了”，首次读取中不显示，避免闪一句假话。

`panel.display(field)` 的优先级固定为：`pending` → 浏览器配置引用（`config[field].get()`，Host 推送的最新值）→ `describe` 返回的 `value` → schema 默认值 → 文件内 `FALLBACKS`。这解释了为什么面板改完不重载也能立刻看到值：写入成功后 Host 会把新值通过 config 引用推回来，`display` 直接读引用，而不是等下一次 `describe`。

可写的字段只有 Host `Config` 里声明 `.volatile()` 的那 16 个；`describe` 的 schema 就是这 16 个字段的投影。`enabled`、`command`、`icon*`、`debugLog` 等不在面板里，写配置要重启插件（见 `docs/configuration.md`）。

## 6. 连接器分组的门控

连接器分组的**账号状态**不读 settings，而是读 DSH 的连接器账号流（开关/接收者本身仍是 settings 字段）。命名空间同样按可选依赖处理：`connectorAccountsRemoteOf(ctx)` 先看 `ctx.get('remote.connectorAccounts')`，再看 `ctx.remote.connectorAccounts`；两者都没有时整组显示 `no-connectors`，控件禁用。

| 状态 | 来源 |
| --- | --- |
| `loading` | 初始值，尚未开始探测 |
| `no-connectors` | 这个 DSH 没有 `connectorAccounts` 命名空间 |
| `not-installed` | 账号流有帧，但列表里没有飞书条目 |
| `checking` | 已订阅，等待第一帧；或条目 `display.phase` 为 `checking`/`connecting` |
| `connected` | 条目 `display.phase === 'connected'` |
| `disconnected` | 其它 phase、流正常结束、流抛错、或 5 秒内没有首帧 |
| `unsupported` | settings schema 里没有 `feishuSend`/`feishuTarget`（旧 Host 存不了这两个字段） |

流程：

- `Section` 首次在本文档页面挂载时 `panel.begin()`；`begin()` 在第一次挂载时调 `startConnectors()`，同一 mount 内不重复探测；卸载时 `panel.end()` 停掉流，下次挂载重新探测（这是失败/超时后的重试路径）。
- `remote.watch(controller.signal)` 是一个 `AsyncIterable`；每来一帧就 `adoptAccounts(view)`，按 `packageName === '@deepseek-ai/dsh-feishu'` 或 `key` 包含 `feishu` 找条目，读 `display.phase` 与本地化文案。
- `CONNECTOR_FIRST_FRAME_MS = 5000`：5 秒没有首帧就把状态设为 `disconnected` 并 `controller.abort()`，不让一个不响应的流永远卡住开关。
- 流结束或抛错都只落到 `disconnected`，不冒泡；`stop()` 幂等，`AbortController` 随卸载 abort。
- 开关可动的条件是：schema 有这两个字段、两个字段在 settings 里可写、且状态为 `connected`。不满足时开关 `disabled`，副标题显示对应提示（`feishuNoConnectors`/`feishuNotInstalled`/`feishuChecking`/`feishuDisconnected`/`feishuUnsupported`）。
- 接收者输入框只在 `connectorUsable && feishuSend` 已打开时出现；输入只改 `typed` 草稿，失焦或 Enter 才 `commitText` 写入，避免每个按键一次 Remote。
- 账号名从条目的 `display.status`/`display.detail` 里用“已登录为 …”/“Signed in as …”提取，提取不到就显示“当前登录账号”。

## 7. `PanelSnapshot` 一览

组件只读这一份快照，所有字段都在同一个对象里发布，避免多个 `useState` 之间的撕裂：

| 字段 | 含义 |
| --- | --- |
| `status` | `loading` / `ready` / `unavailable` |
| `error` | 首次读取失败的原因；成功时为 `null` |
| `writable` | profile 是否接受写入（`describe` 的 `writable !== false`） |
| `ns` | 本插件 settings 行的命名空间 id，找到后一直复用 |
| `revision` | 下一次 `update` 要带的并发 revision |
| `fields` | namespace schema 的字段表（`debugPresence`、`activityHoldMs` 等），决定哪些控件可写 |
| `value` | `describe` 返回的已存值 |
| `pending` | 已发出但尚未确认的乐观值，优先级最高 |
| `drag` | 拖动中的滑块位置（显示单位），松手提交后清除 |
| `errors` | 每个字段最近一次写入失败的原因 |
| `typed` | 文本输入框的草稿值（`feishuTarget`），提交后清除 |
| `connectors` | `{ state, account }`：飞书账号门控状态与最后一条账号条目 |
| `presence` | 最近一次心跳快照，开发者指示器读它 |

一次打开/写入的顺序是：`Section` 首次渲染且 subject 命中 → `useEffect` 调 `begin()` → `loading` → `describe()` 返回并 `pickNamespace` → `ready` + `fields/value/revision` → `display()` 渲染控件 → 用户改动 → `write()` 先写 `pending` 再 `update()` → `confirm` 或冲突重读一次或 `reject` → config 引用推送触发订阅回调 → `panel.bump()` 重绘。

## 8. 失败模式与测试

- **没有 settings 服务**：`status = 'unavailable'`，五组 section 照常渲染（开关/滑块/文本框禁用，连接器组给出自己的提示或保持禁用），心跳和开发者指示器继续工作；`test/client.test.js` 的“完全没有设置服务时，心跳仍然照常上报”固定这一点。
- **找不到 namespace 或 `describe` 失败**：`status = 'unavailable'`，只改提示文案；`writable === false` 时 `status = 'ready'` 但每个字段都禁用。两种情况都不会抛到页面外。
- **写失败/冲突**：冲突只重试一次，失败后保留乐观值并在行下显示原因；Remote 调用失败不会冒泡成未捕获 rejection。
- **连接器流不可用/超时/无条目**：分别落到 `no-connectors`/`disconnected`/`not-installed`，开关保持禁用，提示行说明下一步；5 秒首帧超时会 abort 当前流，下一次挂载重试，不会无限等待。
- **旧 Host 没有这两个字段**：schema 缺 `feishuSend`/`feishuTarget` 时整组标为 `unsupported`（“当前版本不支持”），不会尝试写入不存在的字段。
- **订阅泄漏**：两个 `ctx.effect` 分别清理计时器/监听器和 config/locale 订阅；组件卸载后 fake React 的订阅表必须为空。
- **加载失败**：模块体在加载时调用 `window.__ModuleLoader__`，没有 `window` 会在 import 阶段抛错；`factory` 从 `require('react')` 拿不到 React 会在激活阶段抛错。这两者都是环境问题，不是运行时降级点。
- **已知限制**：面板文案（`UI_TEXT`）和它的 `UiCopy` 形状都在 `src/client/ui/copy.ts`；这张表随 `dist/client.js` 一起编译，不来自 `locale/*.json`，所以改文案要改 `src/client/ui/copy.ts` 里的 `zh`/`en` 一对并重新构建。构建只从 Host 注入通用的 `localizeText`/`resolveLocale` 运行时。带槽位的行是 `{name}`/`{seconds}` 模板，由客户端自己的 `format` 填空，不再是函数。客户端只处理 volatile 字段，非 volatile 字段面板永远不可写。`describe` 读到的 `value` 可能被其他页面改旧，但 `display` 优先读推送的 config 引用，所以显示仍是最新值。

测试集中在 `test/client.test.js`（44 项）：`createPage` 伪造 `window/document/__ModuleLoader__/Date.now/setInterval`，`createReactHarness` 用假 React 渲染树并记录 effect/订阅，`settings` 参数有 `'remote'`、`'get'`、`'absent'` 三种模式，`connectorAccounts` 可注入账号流/缺失/超时，`OWN_SUBJECT` 固定为 `{ kind: 'bundle', pkg: { name: 'dsh-attentive' } }`。断言覆盖门控事件、每秒 mark、无 settings 的心跳、五组控件、语言切换、写入 revision/冲突重试/失败降级、连接器门控与 teardown。

| 测试组 | 固定的行为 |
| --- | --- |
| heartbeat | 可见/聚焦/活动三条同时满足才 mark；hold 过期停 mark；hold 值每拍现读；无主视图 Session 不 mark；mark 的 payload 是 acknowledge |
| listeners | 八个事件的 target/type/passive/capture 与代码一致；清理函数移除计时器与全部监听器 |
| panel subject | 非本插件的 subject 返回 `null`；未打开详情页不 `describe` |
| panel controls | 五组 section 的标题与语言切换；16 个字段都有对应控件（接收者输入框按门控出现）；滑块只拖动不写、松手换算毫秒；超出导轨的既有值如实显示 |
| settings write | 开关/语言分段写入带 revision；冲突重新 describe 后重试一次；返回的新 revision 供下一次写入；`ctx.get` 暴露命名空间也可写 |
| settings absent | 无设置服务时控件禁用并提示，心跳照常；找不到命名空间同样降级；只有 volatile 字段可改 |
| connector gate | 无 `connectorAccounts` → `no-connectors`；有流但无飞书条目 → `not-installed`；`connected` 才让开关可动；`checking`/`disconnected`/5 秒超时/流抛错各有提示；schema 缺字段 → `unsupported`；卸载 abort 账号流 |
| store contract | `getSnapshot` 稳定、订阅可退订、touch/wake/beat 的语义与快照字段 |

下一份：`docs/configuration.md` 是 39 项配置与常见组合的参考。
