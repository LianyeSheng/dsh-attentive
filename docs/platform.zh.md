# 跨平台后端

[English](/docs/platform.md) | 中文

这份文件回答：Host 半边怎样在不依赖浏览器的情况下把一条通知交给操作系统、三个平台各自跑什么命令、每个特化由 `src/platform/` 下的哪个文件负责、`run()` 为什么这样写，以及新增第四种平台要改哪些文件。`DesktopBackend` 之上的一切（回合决策、文案、presence）都与平台无关。

## 1. `DesktopBackend` 契约

`src/platform/types.ts` 定义唯一接口，`src/platform/index.ts` 按 `process.platform` 选一个实现：

| 成员 | 签名 | 说明 |
| --- | --- | --- |
| `id` | `PlatformId` | `'linux' \| 'darwin' \| 'win32'` |
| `cueFormat` | `CueFormat` | `'any'` 能放 `.ogg`；`'wav'` 只放未压缩音频，Host 会换 `.wav` 同名文件 |
| `soundInNotification` | `boolean`（可选） | 为 `true` 时 `notify` 自带 cue：Linux 交给通知服务、macOS 写进通知的 `sound name`；调用方不再调 `playCue`，音量与 Focus 由平台自行施加 |
| `installCues` | `(cues: CueFiles) => CueSounds`（可选） | 把解析好的 cue 安装到平台能按名字引用的地方；macOS 复制进 `~/Library/Sounds` 并返回每个 outcome 的声音名 |
| `prepareIcons` | `(settings: IconSettings, packageDir) => IconResolver`（可选） | 为能显示自定义图标的平台解析配置；Linux 返回每条 cue 的路径或主题名 |
| `notify` | `(request: NotificationRequest, options: BackendOptions) => Promise<DeliveryResult>` | 弹一条通知 |
| `playCue` | `(file: string, options: BackendOptions) => Promise<DeliveryResult>`（可选） | 播放音效；自带 cue 的后端不实现 |
| `dispose` | `() => void` | 杀掉本后端仍持有的子进程 |

- **永不 throw、永不 reject**：每个方法都返回结果对象；调用方 `delivery.ts` 负责解释并写日志。`run()` 的同步 `spawn` 失败也会转成 `RunResult.error`，平台层再用 `guarded()`（macOS/Windows）或直接 `delivered()`（Linux）兜住纯函数抛错。
- `DeliveryResult`：`{ ok, code?, signal?, detail?, unsupported? }`；`code` 是子进程退出码，`signal` 是终止信号，`detail` 是给日志看的一句话。
- `BackendOptions` 的 `command` 目前只有 Linux 读；macOS/Windows 忽略它。
- **自带 cue 的后端**：`soundInNotification` 为 `true` 时，cue 随通知一起发出；`delivery.ts` 会在 `NotificationRequest` 里填 `cue`、`withSound`、`soundName`、`cueFile`，本次投递不再调用 `playCue`。Linux 把 `cueFile` 作为 `sound-file` hint 交给通知服务，macOS 先安装再按名播放；Focus 是否静音由平台决定。
- **平台特化留在后端之下。** `src/index.ts` 只问 `backend.prepareIcons` 与 `backend.installCues`，钩子不存在就当该平台没有；`src/platform/` 之上的模块代码里不出现 `darwin`、`win32`、`notify-send`、`~/Library/Sounds` 或 XDG 图标路径。这两个可选钩子是核心唯一会问到平台形状的地方。
- `NotificationRequest`：`{ title, body, icon, appName, urgency, timeoutMs }`，另有只有自带 cue 的后端才读的 `cue`、`withSound`、`soundName`、`cueFile`；标题和正文已由上层拍平为单行纯文本。

**源码布局。** `src/platform/` 就是平台层，`src/` 里没有平台分支：

| 路径 | 负责 |
| --- | --- |
| `types.ts` | `DesktopBackend` 契约与平台侧词汇（`CueFiles`、`CueSounds`、`IconSettings`、`IconResolver`、`NotificationRequest`） |
| `index.ts` | `createBackend`，唯一按 `process.platform` 分派的地方 |
| `run.ts` / `executable.ts` | 共享助手：spawn/捕获/清理，以及飞书连接器也用的 Windows `.exe` 后缀 |
| `linux/` | `index.ts`（后端）、`args.ts`（`notify-send` argv）、`icons.ts`（freedesktop 图标解析） |
| `darwin/` | `index.ts`（后端）、`script.ts`（AppleScript）、`sounds.ts`（安装到 `~/Library/Sounds`） |
| `win32/` | `index.ts`（后端）、`script.ts`（PowerShell toast、balloon 与 cue 脚本） |

## 2. `run()` 与 `killAll()`

`src/platform/run.ts` 是平台层唯一**运行时** import `node:child_process`（`spawn`）的文件；飞书连接器也复用它来跑 `lark-cli`，所以平台层与附加通道共享同一套 spawn/捕获/清理语义。它负责三件事：

1. **spawn 且不抛**：`spawn()` 的同步异常被捕获并返回 `{ code: null, signal: null, error }`；`child.on('error')` 与 `child.on('close')` 都汇入同一个 `settle`，只 resolve 一次。
2. **限量捕获**：`RunCapture` 按字符数截断 stdout/stderr；没请求的流用 `'ignore'`，不会把大输出读进内存。语音/通知命令的输出只进 debug 日志，不需要完整内容。
3. **登记存活子进程**：每个 child 都加入调用方的 `Set<ChildProcess>`；settle 时删除；`dispose()` 调 `killAll(children)` 杀掉仍在跑的进程并清空集合。

`src/platform/executable.ts` 是另一个共享助手：Windows 上加 `.exe`，飞书连接器用它解析 `lark-cli`，所以连接器不必按 `process.platform` 分支。

各后端传的上限：三个平台的 notify 都是 `stderr: 2000`，会 spawn 的 cue 命令也用同一个上限。这些数字只影响日志详细程度，不影响退出码判断。

## 3. 一次投递在平台层的展开

`delivery.notify` 调 `backend.notify(request, backendOptions)` 后**不 await**：它立即返回，平台进程在后台跑，退出时由 `.then` 记日志。cue 要么随通知一起发出（Linux 与 macOS），要么紧接着独立 spawn（Windows），所以慢的弹窗命令不会拖住声音。一次成功/失败在平台层只有四种结局：

| 结局 | 产生位置 | `DeliveryResult` 形状 | 典型日志 |
| --- | --- | --- | --- |
| 同步抛错 | 命令构造函数或纯函数 | 不会产生；`delivery` 捕获 | `spawn-failed` / `sound-spawn-failed` |
| 起不来 | `run()` 的 `spawn` 异常 | `code: null, error: '...'` | `failed`（Linux）/ `sent` 带 `code: null`（macOS/Windows） |
| 跑完但非 0 | 子进程退出 | `ok: false, code, signal, detail: stderr` | `sent`（通知）；`sound-failed`（音效） |
| 根本没得跑 | 不是自带 cue、又没实现 `playCue` 的后端（目前没有） | `ok: false, unsupported: true, detail` | 音效路径记 `sound-unsupported`，不 spawn |

平台测试不能碰真实桌面：`test/platform.test.js` 用 `mkdtempSync` 建 `SCRATCH`，写 `/bin/sh` 假可执行文件，再把 `createDarwinBackend({ osascript })` / `createWindowsBackend({ powershell })` 指过去；纯 argv/AppleScript/PowerShell 构造函数直接断言字符串，不需要对应 OS。

## 4. Linux

Linux 是参考实现，`src/platform/linux/args.ts` 的 argv 构造函数也供测试和 README 直接引用。

**通知**：默认 `notify-send`——`command` 为空时用 `linux/index.ts` 里的 `DEFAULT_NOTIFY_SEND`；也可用 `command` 换可执行文件或绝对路径。argv 形状：

```text
-a <appName> -u <urgency> -t <timeoutMs> [-i <icon>] [--hint string:sound-file:<cue>] -- <title> <body>
```

`-t` 取 `Math.floor(timeoutMs)`；`--` 终止选项解析，正文以 `-` 开头也不会被当成参数；`icon` 为空时省略 `-i`。

**声音**：插件不再 spawn 播放器，也没有自己的音量。需要 cue 时，`notify` 把已解析的 `.wav` 文件作为 freedesktop `sound-file` hint 带上，是否播放、音量多大、Focus 是否静音都交给通知服务决定。`cueFormat` 是 `'wav'`，Host 会先把 `.ogg` 换成 `.wav` 兄弟文件再拼 hint；后端没有 `playCue`。

**已知限制**：需要 libnotify 兼容的 `notify-send` 和正在运行的通知守护进程（mako/dunst/quickshell 等）；需要能连到 session D-Bus（systemd 用户单元通常已带环境）；忽略该 hint 的守护进程（例如 mako）完全不响提示音——播放已经归平台，不再归插件；`linux/icons.ts` 会先把图标主题名解析成 hicolor 里最大的 PNG，解析失败才把名字交给守护进程。

## 5. macOS

`src/platform/darwin/index.ts` 直接调用系统自带的 `osascript`；纯 AppleScript 构造函数在 `darwin/script.ts`，音效安装在 `darwin/sounds.ts`。不再附带 helper、bundle 或二进制，除了复制到 `~/Library/Sounds` 的音效文件之外不安装任何东西。

**通知**：`osascript -e 'display notification "<body>" with title "<title>"[ subtitle "<appName>"][ sound name "<name>"]'`；`escapeAppleScript` 把控制字符压成一个空格并转义反斜杠与双引号，保证整条语句仍是单个 `-e` 参数。`display notification` 没有应用名参数：弹窗归因给 `osascript` 宿主，`appName` 放进 `subtitle`。AppleScript 通知不能带自定义图片，因此 `icon`、`iconError`、`iconAttention` 只对 Linux 有效。

**声音**：声音由通知按名字播放。后端实现 `installCues`：激活时 `installNotificationSounds`（在 `darwin/sounds.ts`）把每条已解析的 cue 复制到 `~/Library/Sounds/dsh-attentive-<completed|attention|error>.<ext>`，AppleScript 再按名字引用它，Focus 对弹窗和声音的处置完全交给 macOS。用户自配、系统可解码的文件（`.wav`、`.aiff`、`.aif`、`.mp3`、`.m4a`）同样复制；复制失败或格式不支持时回退到系统声音 Glass / Ping / Basso。后端没有 `playCue`，也从不运行 `afplay`；插件没有自己的音量，声音跟随系统提醒音量。`cueFormat` 是 `'wav'`，Host 会先把随包的 `.ogg` 换成同名 `.wav` 再安装。

**已知限制**：要求 macOS 14 及以上；弹窗归因 Script Editor，点击会打开 Script Editor；不支持自定义通知图标；声音按名字从声音库解析，安装到 `~/Library/Sounds` 的文件在卸载插件时不会删除，名字无法解析时弹窗会静音；系统通知权限只能通过 `osascript` 的退出码观察。

## 6. Windows

`src/platform/win32/index.ts` 每次操作起一个 PowerShell（`-NoProfile -NonInteractive`，通知再加 `-ExecutionPolicy Bypass -Command`）；纯脚本构造函数在 `win32/script.ts`。

**通知**：一个 `toastScript` 同时包含两条投递路径：

1. 首选 WinRT toast：`ToastNotificationManager` + `XmlDocument.LoadXml` + `CreateToastNotifier(POWERSHELL_APP_ID)`；文本节点由 `escapeXml` 转义 `& < > " '`。
2. WinRT 不可用（Windows 8、Server Core、被锁定的主机）时退回 .NET 的 `NotifyIcon.ShowBalloonTip(timeoutMs, title, body, 'Info')`，随后 `Start-Sleep -Milliseconds 8000` 让负责气泡的进程活到 Windows 画出来，再 `Dispose()`。

脚本用 `$ErrorActionPreference = 'Stop'`；toast 成功或 balloon 成功都正常退出 0，两者都失败才非 0。`POWERSHELL_APP_ID` 是 PowerShell 已注册的 Start Menu AppUserModelID：

```text
{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe
```

**音效**：`.wav` 用 `(New-Object Media.SoundPlayer '<path>').PlaySync()`；非 `.wav` 用 `[System.Media.SystemSounds]::Asterisk.Play()`。播放走混音器级别：没有 per-file 音量可设，重采样也不值得做。`cueFormat` 是 `'wav'`。

**已知限制**：toast 归给 PowerShell 的 AppID，不是 DSH 自己的应用名/图标；Focus Assist 交给系统，插件不读取；balloon 路径要固定 sleep 8 秒，通知进程会存活这么久，`sent` 日志也相应延后（音效不受影响，它和通知是并行的）。

## 7. 加第四种平台

新增平台是“新增一个实现 + 三处接线 + 资产/清单”，不需要改回合逻辑。按顺序：

| 步骤 | 文件 | 动作 |
| --- | --- | --- |
| 1 | `src/platform/types.ts` | 给 `PlatformId` 加成员；若需要新的每调用参数，扩展 `BackendOptions` |
| 2 | `src/platform/<id>/index.ts` | 导出 `createXBackend(overrides?)`，实现 `DesktopBackend`；纯 argv/脚本构造函数放同目录的兄弟文件，便于无该 OS 的机器单测；只用 `run/killAll`，不直接 import `node:child_process` |
| 3 | `src/platform/index.ts` | `export { createXBackend }`，并在 `createBackend` 的 `switch` 加 `case`；未知平台仍然回退 Linux |
| 4 | `src/platform/<id>/` | 设置 `cueFormat`；平台按名字引用 cue 时实现 `installCues`（参照 `darwin/sounds.ts`），能显示自定义图标时实现 `prepareIcons`（参照 `linux/icons.ts`）。不要在后端之上加平台分支 |
| 5 | `src/delivery.ts` | 只有新增 `BackendOptions` 字段时才需要把配置值接进去；普通平台不动 |
| 6 | `package.json` | `dsh.bundle.platforms` 加平台名；`keywords` 视需要加；`files` 不用改（`dist` 全带） |
| 7 | `test/platform.test.js` | 用 `SCRATCH` 里的假可执行文件覆盖 notify、平台带 `playCue` 时的播放路径与 dispose；`createBackend` 的 dispatch 断言加一行 |
| 8 | 文档 | 本文件、`docs/configuration.md` 的平台列、README 的平台矩阵 |

约束：平台目录名和 `process.platform` 值一致（`darwin`、`win32`、`linux` 先例）；目录里的 `index.ts` 是唯一入口，`createBackend` 在 `src/platform/index.ts` 静态 import 三个实现，新增实现也要静态导出；平台兄弟目录之间不互相 import（`guarded()` 在 macOS/Windows 里各有一份，是故意的）。能显示自定义图标的平台实现 `prepareIcons`，按名字引用 cue 的平台实现 `installCues`。共享助手一旦长出平台分支，就把整条规则移进它所属的平台目录。

## 8. 平台能力矩阵

| 能力 | Linux | macOS | Windows |
| --- | --- | --- | --- |
| 弹窗命令 | `notify-send`（可配） | `osascript` | PowerShell（WinRT toast → balloon） |
| cue 投递 | `notify-send` 的 `sound-file` hint，由通知服务播放 | AppleScript 的 `sound name`，由通知服务播放 | 弹窗后由 `SoundPlayer` 播放，非 WAV 用系统 Asterisk |
| cue 格式 | `wav`（拼 hint 前 `.ogg`→`.wav`） | `wav`（`.ogg`→`.wav`；安装到 `~/Library/Sounds` 按名播放） | `wav`（`.ogg`→`.wav`） |
| 自定义图标 | 是 | 否 | 否 |
| cue 音量 | 系统：通知服务 / 桌面混音器 | 系统：提醒音量 | 系统：混音器 |
| `appName` | `-a` | `subtitle` | 忽略 |
| `timeoutMs` | `-t` | 忽略 | 仅 balloon |
| 需要额外安装 | libnotify + 通知守护进程 | 无（`osascript` 随系统；macOS 14+） | 无（系统自带 PowerShell） |

## 9. 排障入口

后端只把事实交给 `delivery.ts`： `sent`/`failed`/`spawn-failed`/`sound-*` 这些日志行就是排障入口。macOS 上若弹窗或具名提示音缺失，先确认 `~/Library/Sounds/dsh-attentive-<completed|attention|error>.wav` 存在、且系统已允许通知；声音名无法解析时弹窗会静音。Linux 上忽略 `sound-file` hint 的守护进程（例如 mako）完全不响提示音，这是平台的选择，不是插件故障。平台命令本身不写日志、不重试；一次调用失败就是一次失败，下一次通知重新 spawn。飞书通道复用 `run()`，它的失败行是 `connector-*`，与桌面通道完全独立。`debugLog` 的字段表见 `docs/modules.md`。

下一份：`docs/client.md` 讲浏览器半边的心跳、面板与连接器门控。
