# 开发流程

[English](/docs/development.md) | 中文

这份文件回答：本地怎样构建、类型检查和跑测试；六类测试各自伪造了什么；加配置项、文案、面板控件、平台后端时按什么顺序改哪些文件；以及发布前要核对什么。它假设你已经读过 `docs/modules.md` 的模块边界。

## 1. 环境与命令

要求 Node ≥ 22（`package.json` 的 `engines.node`）、pnpm。测试不依赖真实桌面：`plugin.test.js` 注入内存版后端，`platform.test.js` 用假可执行文件，所以跑测试不会弹通知，也不会出声。

| 命令 | 作用 |
| --- | --- |
| `pnpm install` | 安装唯一的开发依赖（TypeScript 与 `@types/node`） |
| `pnpm run build` | `tsc -p tsconfig.json && tsc -p tsconfig.client.json && node scripts/build-client-bundle.mjs` → `dist/`（Host + 单文件 client；构建拼接 `src/client/` 模块、注入通用取词器并清理中间产物） |
| `pnpm run typecheck` | 两次 tsc 各加 `--noEmit`，不写 `dist/`（不跑注入脚本） |
| `pnpm test` | 先 `build`，再 `node --test "test/*.test.js"`；当前 **234 项全过** |
| `node --test "test/*.test.js"` | `dist/` 已构建时直接跑测试（`platform.test.js` 直接 import `src/*.ts`） |
| `pnpm run sounds` / `pnpm run icons` | 用 `python3 tools/make-*.py` 重新生成音效/图标资产 |
| `pnpm run macos-helper` | 用 `bash src/macos/helper/build.sh` 重建 macOS 通知 helper（需 macOS + 命令行工具）；产物 `src/macos/bin/dsh-attentive-notify` 入库 |
| `pnpm pack --dry-run --json` | 打包自查，不写 tarball；会先跑 `prepack` 的 build |

`test/platform.test.js` 直接 `import ../src/platform/*.ts`，依赖 Node 的类型剥离；Node 22.18 之前需要显式 `--experimental-strip-types`，Node 22.18 起默认开启。

## 2. 测试策略

| 文件 | 项数 | 测什么 | 怎样伪造 DSH / 桌面 |
| --- | --- | --- | --- |
| `plugin.test.js` | 75 | Host 端到端：回合、方案 A、presence、实时配置、飞书接线、设置页策略、生命周期 | 假 Cordis `ctx`（记录 listeners/disposers）；内存版假桌面后端只记录通知与 cue、不 spawn；`liveRef` 模拟 volatile；异步 generator 假 `sessionStatus`；假 `settings`/`clientModules`/`Connector` |
| `client.test.js` | 44 | 心跳 store、每秒 mark、四组面板、settings 写入、连接器门控、teardown | 假 `window`/`document`/`__ModuleLoader__`；假 `Date.now`/`setInterval`；假 React 渲染树；`settings` 三种模式；假 `connectorAccounts` 流 |
| `platform.test.js` | 41 | macOS/Windows 纯 argv/脚本构造、Linux/macOS/Windows 的真实 spawn 路径（含 helper argv 与 helper/osascript 分发）、dispose | `mkdtempSync` 写 `/bin/sh` 假可执行文件；`createDarwinBackend({ osascript, afplay, helperPath })` 指过去；不碰真实桌面 |
| `connector.test.js` | 24 | 飞书 CLI 发现、`auth status` 解析、argv、文本截断、probe 缓存/并发、send 失败、dispose | 注入 `run`/`resolveCli`/`cli`；用临时目录造假 `@larksuite/cli` 包与假 CLI |
| `notify.test.js` | 34 | 纯函数：`resolveOptions`、volatile 解引用、文本、计划/两槽、资产、`LEVELS`、指导语、双语文案 | 无 I/O；扫描真实包目录里的 `icons/`、`sounds/` |
| `i18n.test.js` | 16 | 语言归一化、优先级、`localizeText`、偏好探针顺序、1 秒缓存 | 假 `clientModules`/`settings` 对象；不需要 DSH |

**DSH 的伪造方式**：`plugin.test.js` 的 `ctx` 实现 `effect`/`on`/`get`/`inject`/`tools`/`agents`/`systemPrompt`；`inject(['settings'], cb)` 在服务缺失时不调用 `cb`，与 Cordis 的“child 保持 pending”一致。`activate(ctx, config, { connector, backend })` 让测试替换飞书通道与桌面后端；harness 默认注入假后端，因此没有测试会构建本机真实后端。其余（options、presence、turn、delivery）保持 Host 真实接线。

**真实 schemastery / Cordis 的冒烟**：仓库测试**不**加载真实 Cordis，也没有用真实 schemastery 注册插件。`Config` 通过 `process.argv[1]` 解析 DSH 的 `@deepseek-ai/schemastery`，裸 `node --test` 下解析不到，所以 `Config === undefined`，`test/notify.test.js` 里 schema 断言用 `if (Config !== undefined)` 包住；真实 DSH 里才有表单。要冒烟真实环境，构建后把目录装进一个 profile、重载插件、打开详情页看四组控件和 `debugPresence` 指示器，并配一个 `debugLog` 看 `locale`/`sent` 行。

## 3. 加东西的步骤

### 加一个配置项

| 文件 | 动作 |
| --- | --- |
| `src/config.ts` | `Options` 加字段；`DEFAULTS` 加默认值；要面板可改就在 `Config` 加同名字段并挂 `.volatile()`，写清 description |
| 消费模块 | 用 `options.current().<字段>` 而不是 apply 时捕获的变量；只有 activation 语义才用 `activation` 快照 |
| `src/client/core/panel-model.ts` | volatile 且要面板：数字项进 `SLIDERS`，布尔项进 `NOTIFICATION_FIELDS`，文本项单独渲染；兜底值进 `FALLBACKS` |
| `src/client/ui/` | 新设置对应的控件、section 渲染器和文案表 |
| `test/notify.test.js` | 默认值/解析/volatile 引用断言 |
| `test/plugin.test.js` | 改完下一张通知就生效的端到端断言 |
| `test/client.test.js` | 控件存在、写入值、禁用条件 |
| `docs/configuration.md` | 35 项表加一行；volatile/面板计数同步 |

### 加一条文案

| 位置 | 动作 |
| --- | --- |
| 用户可见的通知文案 | `src/notify.ts`：`NotificationText` 加字段、`NOTIFICATION_TEXT` 写 zh/en 一对，由 `notificationText(locale)` 解析；调用点用 `text.<字段>` |
| 面板文案/提示 | `src/client/ui/copy.ts`：`UiCopy` 加字段、`UI_TEXT` 写中英两值；控件 label/description 同步。带槽位的行是 `{name}` 模板，由客户端的 `format` 填空，不再写成函数 |
| 模型可见文本 | `src/tool.ts` 的 `NOTIFY_GUIDANCE`、`DECISION_REMINDER`、工具 description 或 `RECEIPT_TEXT`；这段文本和示例都是英文，测试按正则或整行断言关键句 |
| 测试 | `notify.test.js` 每条用户可见通知文案两种语言各断言一次；`i18n.test.js` 测通用取词器；client 文案按语言切换断言 |

`locale/zh.json`、`locale/en.json` 只放插件在 DSH 插件列表里的标题/描述，不放运行时通知文案。

双语规则只覆盖用户可见文本。config schema 的 description、工具的 description 与参数 description、以及 platform/connector 的内部错误日志按设计保持英文：读它们的是开发者或模型，不是最终用户，不要翻译成两份。

### 加一个面板控件

1. 字段必须先在 `Config` 里是 `.volatile()`，否则浏览器 boot 收不到、面板 schema 也不会有它。
2. 数字进 `src/client/core/panel-model.ts` 的 `SLIDERS`（field/unit/min/max/step），开关进 `NOTIFICATION_FIELDS`，再改对应的 `src/client/ui/` 控件或 section 渲染器；文本输入参照 `feishuTarget`（`typed` 草稿 + 失焦/Enter 提交）。
3. `FALLBACKS` 加兜底值；如果控件有独立可用条件，扩展 `enabled()` 或专门的 gating（参照 `connectorUsable`）。
4. 面板会遍历 `config` 的每个字段并订阅其 `subscribe`，新字段不需要手动加订阅。
5. 测试：`client.test.js` 的渲染/写入/禁用/冲突，`plugin.test.js` 的 Host 实时生效。

### 加一个平台后端

| 步骤 | 文件 |
| --- | --- |
| 1 | `src/platform/types.ts`：`PlatformId` 加成员；需要新参数时扩 `BackendOptions` |
| 2 | `src/platform/<id>.ts`：`createXBackend` 实现 `DesktopBackend`，纯构造函数导出；复用 `run`/`killAll` |
| 3 | `src/platform/index.ts`：导出并加 `createBackend` 的 `case`（未知平台仍回退 Linux） |
| 4 | `src/cues.ts`：决定 `cueFormat` 与 `.wav` 兄弟文件；`src/icons.ts`：不支持自定义图标就忽略 `icon` |
| 5 | `package.json`：`dsh.bundle.platforms` 加平台名；`test/platform.test.js` 加假可执行文件测试 |
| 6 | `docs/platform.md` + `docs/configuration.md` 的平台列 |

详见 `docs/platform.md` 第 7 节。

### 加一个连接器通道（参照飞书）

1. `src/types.ts` 已定义 `Connector`/`DisposableConnector`；新通道实现 `send(text, target)` 与 `dispose()`。
2. `src/connectors/<name>.ts`：发现传输、探测账号、构造 argv/请求；`record` 只写 `connector-*` 日志，绝不 reject。
3. `src/config.ts` 加两个 volatile 字段（开关 + receiver），`src/delivery.ts` 的 `sendViaConnector` 按 `feishuSend` 的方式现读配置。
4. `src/client/ui/sections/connectors.ts` 加分组、`src/client/core/panel.ts` 加账号流门控（参考 `connectorAccounts`）；旧 DSH 缺字段/命名空间时整组禁用。
5. `test/connector.test.js` 加注入式测试；`plugin.test.js` 加假 `Connector` 的接线断言。

### 改包名

代码里要同步**四处**：

1. `package.json` 的 `name`；
2. `src/index.ts` 的 `export const name`；
3. `cordis.patch.yml` 插入行的 `id` 与 `name`；
4. `src/client.ts` 的 `PACKAGE` 常量与 `window.__ModuleLoader__.load({ id })`。

另外 README/`docs/*` 的标题、npm 关键词也建议一起改；旧 profile 里写着旧包名的 row 要手动迁移。

## 4. 发布

- **发布顺序是 PR → 合并 → npm 发布**：先发起 pull request，正式合并进 `main`，再用 `pnpm publish` 发布合并后的版本。不要从未合并的分支发布；如果 `package.json` 里的版本已在 registry 上，就在 PR 里先升版本，并在发布后用 `npm view dsh-attentive@<version> version` 核验，才算发布完成。
- **`dist/` 不进 git**：构建产物只随 npm 包发布。仓库软链安装的 profile 必须先 `pnpm run build`；`prepack` 与 `prepublishOnly` 都会在打包/发布前重建。
- `pnpm pack --dry-run --json` 当前是 **92 个文件**：`dist/` 42 个（`client.js`、Host 各模块的 `.js`/`.d.ts`、复制的 `i18n.types.d.ts`、`platform/*`、`connectors/*`）+ 50 个非 dist 文件（`LICENSE`、`package.json`、`index.js`、`cordis.patch.yml`、`README.md` 及其 `.zh.md`、`.i18n.yaml` 对侧、`icon.svg`、`docs/*` 18 个（六篇文档各含 `.md`、`.zh.md`、`.i18n.yaml`）、`locale/*.json` 2、`icons/*.png` 3、`sounds/*` 10、`tools/*.py` 2、`src/macos/*` 7 个：预构建的 `bin/dsh-attentive-notify`、`helper/*` 五个源文件与 `NOTICE`）。新增源文件或文档后这个数字会变，发布前重新核对。
- 发布：`pnpm publish`（第一次先 `pnpm login`）；想先看产物用 `pnpm pack --pack-destination /tmp`。
- `engines.dsh: ^0.2.0` 由 DSH 的 `plugin-compatibility.ts` 用 `semver.satisfies(runtime, range, { includePrerelease: true })` 检查；因此当前 `0.2.3-alpha.3` 能通过，而普通 semver 规则（不含 prerelease）会判为不满足。改这个范围前先想清楚要不要支持 prerelease。
- `engines.node >= 22`；`dsh.bundle.platforms` 决定这个 bundle 允许在哪些平台安装；`dsh.client.platform = web` 决定浏览器半边加载。

## 5. 常见坑

- **`.ts` 后缀 import**：`tsconfig.json` 用 `module: NodeNext` + `rewriteRelativeImportExtensions`，源码里写 `./turn.ts` 才合法；编译后 tsc 会改写成 `.js`。别改成无后缀或 `.js`。
- **构建后的 client 不能有运行时 import/export/JSX**：`src/client/` 下的源文件用 ESM 让 tsc 做类型检查，但 `scripts/build-client-bundle.mjs` 会剥掉 import/export 标记、拒绝残留并注入通用的 `localizeText`/`resolveLocale` 运行时。组件只能 `React.createElement`。`tsconfig.client.json` 的 `types: []` 也意味着别依赖 Node 类型。
- **`process.argv[1]` 解析 schemastery**：`config.ts` 用 `createRequire(process.argv[1] ?? import.meta.url)` 去 DSH 的安装路径找 `@deepseek-ai/schemastery`；裸 Node 下没有，`Config` 是 `undefined` 是预期，不是构建错误。
- **改了 `src/**` 忘记 build**：profile 跑的是 `dist/`；`pnpm test` 会先 build，手动验证前也要 build，否则跑的是旧产物。
- **platform 测试依赖类型剥离**：Node 22.18 以下需要 `--experimental-strip-types`；太老的 Node 直接报语法错误。
- **连接器测试不能碰真实 `lark-cli`**：用 `run`/`resolveCli`/`cli` 注入；否则测试会依赖开发机上装了什么、有没有登录。
- **`Config` 只在 DSH 里存在**：schema 断言要带 `if (Config !== undefined)`；别把裸 Node 下 `Config === undefined` 当回归。
- **改包名不是只改 `package.json`**：见上一节四处；client 的 `PACKAGE` 还决定详情页 subject 匹配，漏改会让面板不出现。
- **测试必须保持 dry run**：harness 默认注入内存版后端。若让 `activate` 构建真实的平台后端，在 macOS/Windows 上会真的弹通知、真的出声，而且 cue 路径（`.ogg` 还是 `.wav`）会变得依赖平台；需要脚本化失败时传 `{ backend }`。
- **`node --test` 的参数是 glob，不是目录**：`node --test test/` 会把 `test/` 当模块路径，在 Node 22 及以上报 `MODULE_NOT_FOUND`；写成带引号的 `node --test "test/*.test.js"`（引号也让它在 Windows 上可用，cmd 不会展开通配符）。
- **测试不要写死系统命令路径**：`/bin/true`、`/bin/false` 只有 Linux 有，macOS 放在 `/usr/bin`；按 `platform.test.js` 的做法，在 `SCRATCH` 或临时目录里造一个假可执行文件。
- **改 `src/macos/helper/*` 必须重建并提交二进制**：重跑 `pnpm run macos-helper`，不要手改 `src/macos/bin/dsh-attentive-notify`。缺失 helper 会静默回退：测试和运行仍能工作，但 macOS 后端改用 `osascript` + `afplay`，失去自定义图标与具名通知声音。

上一份：`docs/configuration.md`；回到总览可读 `docs/architecture.md`。
