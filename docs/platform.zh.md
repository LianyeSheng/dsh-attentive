# 跨平台后端

[English](/docs/platform.md) | 中文

这份文件回答：Host 半边怎样在不依赖浏览器的情况下把一条通知交给操作系统、三个平台各自跑什么命令、`run()` 为什么这样写，以及新增第四种平台要改哪些文件。`DesktopBackend` 之上的一切（回合决策、文案、presence）都与平台无关。

## 1. `DesktopBackend` 契约

`src/platform/types.ts` 定义唯一接口，`src/platform/index.ts` 按 `process.platform` 选一个实现：

| 成员 | 签名 | 说明 |
| --- | --- | --- |
| `id` | `PlatformId` | `'linux' \| 'darwin' \| 'win32'` |
| `cueFormat` | `CueFormat` | `'any'` 能放 `.ogg`；`'wav'` 只放未压缩音频，Host 会换 `.wav` 同名文件 |
| `soundInNotification` | `boolean`（可选） | 为 `true` 时 `notify` 自带 cue；调用方不再调 `playCue`，Focus 由 macOS 自行施加 |
| `notify` | `(request: NotificationRequest, options: BackendOptions) => Promise<DeliveryResult>` | 弹一条通知 |
| `playCue` | `(file: string, volume: number, options: BackendOptions) => Promise<DeliveryResult>` | 播放音效 |
| `dispose` | `() => void` | 杀掉本后端仍持有的子进程 |

- **永不 throw、永不 reject**：每个方法都返回结果对象；调用方 `delivery.ts` 负责解释并写日志。`run()` 的同步 `spawn` 失败也会转成 `RunResult.error`，平台层再用 `guarded()`（macOS/Windows）或直接 `delivered()`（Linux）兜住纯函数抛错。
- `DeliveryResult`：`{ ok, code?, signal?, detail?, unsupported? }`；`code` 是子进程退出码，`signal` 是终止信号，`detail` 是给日志看的一句话。
- `BackendOptions` 的 `command`/`player` 目前只有 Linux 读；macOS/Windows 忽略它们。
- **自带 cue 的后端**：`soundInNotification` 为 `true` 时，cue 随通知一起发出；`delivery.ts` 会在 `NotificationRequest` 里填 `cue`、`withSound`、`soundName`，本次投递不再调用 `playCue`。Focus 是否静音由平台决定。
- `NotificationRequest`：`{ title, body, icon, appName, urgency, timeoutMs }`，另有只有自带 cue 的后端才读的 `cue`、`withSound`、`soundName`；标题和正文已由上层拍平为单行纯文本。

## 2. `run()` 与 `killAll()`

`src/platform/run.ts` 是平台层唯一**运行时** import `node:child_process`（`spawn`）的文件；飞书连接器也复用它来跑 `lark-cli`，所以平台层与附加通道共享同一套 spawn/捕获/清理语义。它负责三件事：

1. **spawn 且不抛**：`spawn()` 的同步异常被捕获并返回 `{ code: null, signal: null, error }`；`child.on('error')` 与 `child.on('close')` 都汇入同一个 `settle`，只 resolve 一次。
2. **限量捕获**：`RunCapture` 按字符数截断 stdout/stderr；没请求的流用 `'ignore'`，不会把大输出读进内存。语音/通知命令的输出只进 debug 日志，不需要完整内容。
3. **登记存活子进程**：每个 child 都加入调用方的 `Set<ChildProcess>`；settle 时删除；`dispose()` 调 `killAll(children)` 杀掉仍在跑的进程并清空集合。

各后端传的上限：三个平台的 notify 都是 `stderr: 2000`，各播放器/音效命令也用同一个上限。这些数字只影响日志详细程度，不影响退出码判断。

## 3. 一次投递在平台层的展开

`delivery.notify` 调 `backend.notify(request, backendOptions)` 后**不 await**：它立即返回，平台进程在后台跑，退出时由 `.then` 记日志；音效紧接着独立 spawn（自带 cue 的后端除外，它的通知已经带了声音），所以慢的弹窗命令不会拖住声音。一次成功/失败在平台层只有四种结局：

| 结局 | 产生位置 | `DeliveryResult` 形状 | 典型日志 |
| --- | --- | --- | --- |
| 同步抛错 | 命令构造函数或纯函数 | 不会产生；`delivery` 捕获 | `spawn-failed` / `sound-spawn-failed` |
| 起不来 | `run()` 的 `spawn` 异常 | `code: null, error: '...'` | `failed`（Linux）/ `sent` 带 `code: null`（macOS/Windows） |
| 跑完但非 0 | 子进程退出 | `ok: false, code, signal, detail: stderr` | `sent`（通知）；`sound-failed`（音效） |
| 根本没得跑 | 如 Linux 无播放器 | `ok: false, unsupported: true, detail` | 音效路径记 `sound-failed`，不 spawn |

平台测试不能碰真实桌面：`test/platform.test.js` 用 `mkdtempSync` 建 `SCRATCH`，写 `/bin/sh` 假可执行文件，再把 `createDarwinBackend({ osascript, afplay })` / `createWindowsBackend({ powershell })` 指过去；纯 argv/AppleScript/PowerShell 构造函数直接断言字符串，不需要对应 OS。

## 4. Linux

Linux 是参考实现，`src/platform/linux.ts` 的 argv 构造函数也供测试和 README 直接引用。

**通知**：默认 `notify-send`，可用 `command` 换可执行文件或绝对路径。argv 形状：

```text
-a <appName> -u <urgency> -t <timeoutMs> [-i <icon>] -- <title> <body>
```

`-t` 取 `Math.floor(timeoutMs)`；`--` 终止选项解析，正文以 `-` 开头也不会被当成参数；`icon` 为空时省略 `-i`。

**播放器**：`PLAYERS` 表按顺序为 `paplay`、`pw-play`、`ffplay`、`mpv`、`aplay`；`pickPlayer(env)` 扫描 `PATH` 的每个目录，返回第一个命中的名字，结果在 backend 内缓存。`player` 非空则直接用（不验证存在）。音量先夹到 0..1，再按播放器换算：

| 播放器 | 参数 |
| --- | --- |
| `paplay` | `--volume=<round(v*65536)> <file>` |
| `pw-play` | `--volume=<v 保留两位> <file>` |
| `ffplay` | `-nodisp -autoexit -loglevel quiet -volume <round(v*100)> <file>` |
| `mpv` | `--no-video --really-quiet --volume=<round(v*100)> <file>` |
| `aplay` | `-q <file>`（不吃音量） |

未知播放器名只传文件路径；没有可用播放器时 `playCue` 返回 `{ ok: false, unsupported: true, detail: 'no audio player' }`，不弹窗也不报错。`cueFormat` 是 `'any'`，所以 host 不会把 `.ogg` 换成 `.wav`。

**已知限制**：需要 libnotify 兼容的 `notify-send` 和正在运行的通知守护进程（mako/dunst/quickshell 等）；需要能连到 session D-Bus（systemd 用户单元通常已带环境）；`aplay` 无音量控制；图标主题名会先尝试解析成 hicolor 里最大的 PNG，解析失败才把名字交给守护进程。

## 5. macOS

`src/platform/darwin.ts` 优先使用随包附带的 helper `src/macos/bin/dsh-attentive-notify`，只有该文件缺失时才回退到系统自带的 `osascript`、`afplay`。helper 是 universal（arm64 + x86_64）二进制，ad-hoc 签名，源码在 `src/macos/helper/`；它不需要 Apple 证书，终端用户也不需要 Xcode 或开发者账号。npm 包已包含 `src/macos/`，所以在 macOS 14 及以上安装插件不需要额外装任何东西。

**构建 helper**：源码是 `src/macos/helper/main.swift`、`BundleIdentifierHook.h`/`.m`、`Info.plist` 和 `build.sh`；`pnpm run macos-helper` 编译两个架构、用 `lipo` 合并并 ad-hoc 签名，产物 `src/macos/bin/dsh-attentive-notify` 入库。构建需要 macOS 与命令行工具（`swiftc`、`clang`、`lipo`、`codesign`）；用户永远不需要执行它。

**通知**：helper 的调用形式是 `dsh-attentive-notify --title <title> --subtitle <appName> --message <body> --sender com.apple.ScriptEditor2 [--sound <name>] [--icon <path>]`。它走已弃用的 legacy `NSUserNotification` API，用 ObjC swizzle 把 main bundle id 伪装成 `com.apple.ScriptEditor2`（与旧的 `osascript` 路径归因一致），并用私有 `_identityImage` key 设置每条通知的图标。通知因此被系统归因到 Script Editor，点击会打开 Script Editor。`request.icon` 只有是绝对文件路径时才会传入，所以插件只能选三种 outcome 图标。

**声音**：声音由通知自身播放。激活时 `installNotificationSounds` 把每条已解析的 cue 复制到 `~/Library/Sounds/dsh-attentive-<completed|attention|error>.<ext>`，helper 收到的是声音名。用户自配、系统可解码的文件（`.wav`、`.aiff`、`.aif`、`.mp3`、`.m4a`）同样复制；复制失败或格式不支持时退回系统声音 Glass / Ping / Basso。Focus 怎样对待弹窗与声音由 macOS 自己决定，所以这条路径不跑 `afplay`；`volume` 对通知声音无效，由系统提醒音量决定。

**回退**：helper 缺失时（源码检出没跑过 `pnpm run macos-helper`，或安装被裁剪），后端保持旧行为：`osascript -e 'display notification ...'`，由 `escapeAppleScript` 压平控制字符并转义反斜杠和双引号；以及 `afplay -v <0..1> <file>`，配 `.wav` 兄弟文件替换和 `afplay` 无法解码时的 `osascript -e beep`。这条路径没有自定义图标；弹窗仍走通知中心（所以 macOS 会对它施加 Focus），而 cue 由 `afplay` 播放，不会被 Focus 静音。

**已知限制**：要求 macOS 14 及以上；helper 依赖已弃用 API 与私有 key（`_identityImage`），未来 macOS 可能使其失效；回退路径只在激活时发现 helper 缺失才会启用，投递时失败不会自动回退；弹窗归因 Script Editor，点击会打开 Script Editor；只能选三种 outcome 图标，不能每条通知任意配图；安装到 `~/Library/Sounds` 的声音卸载时不会清理；系统通知权限与投递失败只能通过退出码观察。

## 6. Windows

`src/platform/win32.ts` 每次操作起一个 PowerShell（`-NoProfile -NonInteractive`，通知再加 `-ExecutionPolicy Bypass -Command`）。

**通知**：一个 `toastScript` 同时包含两条投递路径：

1. 首选 WinRT toast：`ToastNotificationManager` + `XmlDocument.LoadXml` + `CreateToastNotifier(POWERSHELL_APP_ID)`；文本节点由 `escapeXml` 转义 `& < > " '`。
2. WinRT 不可用（Windows 8、Server Core、被锁定的主机）时退回 .NET 的 `NotifyIcon.ShowBalloonTip(timeoutMs, title, body, 'Info')`，随后 `Start-Sleep -Milliseconds 8000` 让负责气泡的进程活到 Windows 画出来，再 `Dispose()`。

脚本用 `$ErrorActionPreference = 'Stop'`；toast 成功或 balloon 成功都正常退出 0，两者都失败才非 0。`POWERSHELL_APP_ID` 是 PowerShell 已注册的 Start Menu AppUserModelID：

```text
{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe
```

**音效**：`.wav` 用 `(New-Object Media.SoundPlayer '<path>').PlaySync()`；非 `.wav` 用 `[System.Media.SystemSounds]::Asterisk.Play()`。`volume` 被明确丢弃：Windows 没有 per-file 音量，播放走混音器级别，重采样不值得做。`cueFormat` 是 `'wav'`。

**已知限制**：toast 归给 PowerShell 的 AppID，不是 DSH 自己的应用名/图标；Focus Assist 交给系统，插件不读取；balloon 路径要固定 sleep 8 秒，通知进程会存活这么久，`sent` 日志也相应延后（音效不受影响，它和通知是并行的）；`volume` 无效。

## 7. 加第四种平台

新增平台是“新增一个实现 + 三处接线 + 资产/清单”，不需要改回合逻辑。按顺序：

| 步骤 | 文件 | 动作 |
| --- | --- | --- |
| 1 | `src/platform/types.ts` | 给 `PlatformId` 加成员；若需要新的每调用参数，扩展 `BackendOptions` |
| 2 | `src/platform/<id>.ts` | 导出 `createXBackend(overrides?)`，实现 `DesktopBackend`；纯 argv/脚本构造函数单独导出，便于无该 OS 的机器单测；只用 `run/killAll`，不直接 import `node:child_process` |
| 3 | `src/platform/index.ts` | `export { createXBackend }`，并在 `createBackend` 的 `switch` 加 `case`；未知平台仍然回退 Linux |
| 4 | `src/cues.ts` / `src/icons.ts` | 决定 `cueFormat`（是否需要 `.wav`）；图标是否可自定义（不可就忽略 `icon`） |
| 5 | `src/delivery.ts` | 只有新增 `BackendOptions` 字段时才需要把配置值接进去；普通平台不动 |
| 6 | `package.json` | `dsh.bundle.platforms` 加平台名；`keywords` 视需要加；`files` 不用改（`dist` 全带） |
| 7 | `test/platform.test.js` | 用 `SCRATCH` 里的假可执行文件覆盖 notify/playCue/dispose；`createBackend` 的 dispatch 断言加一行 |
| 8 | 文档 | 本文件、`docs/configuration.md` 的平台列、README 的平台矩阵 |

约束：平台文件名和 `process.platform` 值一致（`darwin`、`win32`、`linux` 先例）；`createBackend` 在 `src/platform/index.ts` 静态 import 三个实现，新增实现也要静态导出；平台兄弟文件之间不互相 import（`guarded()` 在 macOS/Windows 里各有一份，是故意的）。若新平台的 `notify` 需要图标，先看 `iconFor` 给出的路径/主题名是否是它能接受的形状。

## 8. 平台能力矩阵

| 能力 | Linux | macOS | Windows |
| --- | --- | --- | --- |
| 弹窗命令 | `notify-send`（可配） | `dsh-attentive-notify` helper（回退 `osascript`） | PowerShell（WinRT toast → balloon） |
| 音效播放 | `paplay`/`pw-play`/`ffplay`/`mpv`/`aplay` | helper 按名字播放通知声音（回退路径用 `afplay`/`beep`） | `SoundPlayer`，非 WAV 用系统 Asterisk |
| 音效格式 | `any`（`.ogg`） | `wav`（`.ogg`→`.wav`；安装到 `~/Library/Sounds` 按名播放） | `wav`（`.ogg`→`.wav`） |
| 自定义图标 | 是 | 是（三种 outcome 图标） | 否 |
| 音量 | 是 | 否（系统提醒音量；仅 `afplay` 回退路径） | 否 |
| `appName` | `-a` | `subtitle` | 忽略 |
| `timeoutMs` | `-t` | 忽略 | 仅 balloon |
| 需要额外安装 | libnotify + 通知守护进程 | 无（helper 随包；macOS 14+） | 无（系统自带 PowerShell） |

## 9. 排障入口

后端只把事实交给 `delivery.ts`： `sent`/`failed`/`spawn-failed`/`sound-*` 这些日志行就是排障入口。若自定义图标或具名通知声音缺失，先确认 `src/macos/bin/dsh-attentive-notify` 存在——helper 缺失会静默回退到 `osascript` + `afplay`。平台命令本身不写日志、不重试；一次调用失败就是一次失败，下一次通知重新 spawn。飞书通道复用 `run()`，它的失败行是 `connector-*`，与桌面通道完全独立。`debugLog` 的字段表见 `docs/modules.md`。

下一份：`docs/client.md` 讲浏览器半边的心跳、面板与连接器门控。
