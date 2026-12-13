# Cross-platform backends

English | [中文](/docs/platform.zh.md)

This document answers: how the Host half hands a notification to the operating system without depending on the browser, what commands each of the three platforms runs, which file under `src/platform/` owns each specialization, why `run()` is written the way it is, and which files to change to add a fourth platform. Everything above `DesktopBackend` (turn decisions, copy, presence) is platform-independent.

## 1. The `DesktopBackend` contract

`src/platform/types.ts` defines the single interface, and `src/platform/index.ts` picks one implementation by `process.platform`:

| Member | Signature | Description |
| --- | --- | --- |
| `id` | `PlatformId` | `'linux' \| 'darwin' \| 'win32'` |
| `cueFormat` | `CueFormat` | `'any'` can play `.ogg`; `'wav'` plays only uncompressed audio, and the Host swaps in the `.wav` file with the same name |
| `soundInNotification` | `boolean` (optional) | `true` when `notify` also delivers the cue; the caller then skips `playCue`, and macOS itself applies Focus to it |
| `installCues` | `(cues: CueFiles) => CueSounds` (optional) | Installs the resolved cues where a sound-carrying platform can name them; macOS copies them into `~/Library/Sounds` and returns the name per outcome |
| `prepareIcons` | `(settings: IconSettings, packageDir) => IconResolver` (optional) | Resolves the configured icons for a platform that shows a custom one; Linux returns a path or theme name per cue |
| `notify` | `(request: NotificationRequest, options: BackendOptions) => Promise<DeliveryResult>` | Pops one notification |
| `playCue` | `(file: string, options: BackendOptions) => Promise<DeliveryResult>` (optional) | Plays the sound cue; a sound-carrying backend omits it |
| `dispose` | `() => void` | Kills the child processes this backend still holds |

- **Never throw, never reject**: every method returns a result object; the caller `delivery.ts` interprets it and writes the log. A synchronous `spawn` failure in `run()` is also turned into `RunResult.error`, and the platform layer then catches pure-function throws with `guarded()` (macOS/Windows) or directly with `delivered()` (Linux).
- `DeliveryResult`: `{ ok, code?, signal?, detail?, unsupported? }`; `code` is the child process exit code, `signal` the terminating signal, and `detail` a one-line note for the log.
- Of `BackendOptions`, only Linux reads `command` today; macOS/Windows ignore it.
- **Sound-carrying backends**: when `soundInNotification` is `true`, the cue belongs to the notification; `delivery.ts` fills `cue`, `withSound`, `soundName` and `cueFile` in `NotificationRequest` and does not call `playCue` for that delivery. Linux hands `cueFile` to the notification service as a `sound-file` hint, macOS installs the cue and names it, and the platform decides whether Focus silences it.
- **Platform specializations stay below the backend.** `src/index.ts` asks `backend.prepareIcons` and `backend.installCues` and treats an absent hook as "this platform has none"; no module above `src/platform/` names `darwin`, `win32`, `notify-send`, `~/Library/Sounds` or the XDG icon paths in code. The two optional hooks are the only place core asks for something platform-shaped.
- `NotificationRequest`: `{ title, body, icon, appName, urgency, timeoutMs }` plus `cue`, `withSound`, `soundName` and `cueFile`, which only a sound-carrying backend reads; the title and body have already been flattened to single-line plain text by the layer above.

**Source layout.** `src/platform/` is the platform layer, and `src/` holds no platform branch:

| Path | Owns |
| --- | --- |
| `types.ts` | The `DesktopBackend` contract and the platform-side vocabulary (`CueFiles`, `CueSounds`, `IconSettings`, `IconResolver`, `NotificationRequest`) |
| `index.ts` | `createBackend`, the one dispatch on `process.platform` |
| `run.ts` / `executable.ts` | Shared helpers: spawn/capture/kill, and the Windows `.exe` suffix the Feishu connector also uses |
| `linux/` | `index.ts` (backend), `args.ts` (`notify-send` argv), `icons.ts` (freedesktop icon resolution) |
| `darwin/` | `index.ts` (backend), `script.ts` (AppleScript), `sounds.ts` (`~/Library/Sounds` installation) |
| `win32/` | `index.ts` (backend), `script.ts` (PowerShell toast, balloon and cue scripts) |

## 2. `run()` and `killAll()`

`src/platform/run.ts` is the only file in the platform layer that imports `node:child_process` (`spawn`) **at runtime**; the Feishu connector also reuses it to run `lark-cli`, so the platform layer and the additional channel share the same spawn/capture/cleanup semantics. It is responsible for three things:

1. **Spawn without throwing**: a synchronous exception from `spawn()` is caught and returns `{ code: null, signal: null, error }`; `child.on('error')` and `child.on('close')` both feed into the same `settle`, which resolves only once.
2. **Bounded capture**: `RunCapture` truncates stdout/stderr by character count; streams that were not requested use `'ignore'`, so large output never lands in memory. The output of the sound/notification commands only feeds the debug log, so its full content is not needed.
3. **Track live child processes**: every child is added to the caller's `Set<ChildProcess>` and removed when it settles; `dispose()` calls `killAll(children)` to kill the still-running processes and empty the set.

`src/platform/executable.ts` is the other shared helper: it appends `.exe` on Windows, which the Feishu connector uses to resolve `lark-cli`, so the connector never branches on `process.platform`.

Limits passed by each backend: notify `stderr: 2000` on all three platforms, and the same limit on the cue command where one is spawned. These numbers affect only log verbosity, not the exit-code judgment.

## 3. How one delivery unfolds in the platform layer

After calling `backend.notify(request, backendOptions)`, `delivery.notify` does **not await**: it returns immediately, the platform process runs in the background, and its exit is logged by `.then`. The cue either rides inside the notification (Linux and macOS) or is spawned independently right after (Windows), so a slow popup command never holds the sound back. A success/failure in the platform layer has only four outcomes:

| Outcome | Produced at | `DeliveryResult` shape | Typical log |
| --- | --- | --- | --- |
| Synchronous throw | Command builder or pure function | None produced; `delivery` catches it | `spawn-failed` / `sound-spawn-failed` |
| Cannot start | The `spawn` exception in `run()` | `code: null, error: '...'` | `failed` (Linux) / `sent` with `code: null` (macOS/Windows) |
| Ran to completion but non-zero | Child process exit | `ok: false, code, signal, detail: stderr` | `sent` (notification); `sound-failed` (sound) |
| Nothing to run at all | A backend that is not sound-carrying and omits `playCue` (none today) | `ok: false, unsupported: true, detail` | The sound path records `sound-unsupported` and does not spawn |

Platform tests must not touch a real desktop: `test/platform.test.js` creates `SCRATCH` with `mkdtempSync`, writes fake `/bin/sh` executables, and points `createDarwinBackend({ osascript })` / `createWindowsBackend({ powershell })` at them; the pure argv/AppleScript/PowerShell builders assert strings directly and need no matching OS.

## 4. Linux

Linux is the reference implementation, and the argv builders in `src/platform/linux/args.ts` are also cited directly by tests and the README.

**Notification**: `notify-send` by default — an empty `command` resolves to `DEFAULT_NOTIFY_SEND` in `linux/index.ts`; `command` can swap the executable or an absolute path. The argv shape:

```text
-a <appName> -u <urgency> -t <timeoutMs> [-i <icon>] [--hint string:sound-file:<cue>] -- <title> <body>
```

`-t` takes `Math.floor(timeoutMs)`; `--` ends option parsing, so a body starting with `-` is not taken as an argument; when `icon` is empty, `-i` is omitted.

**Sound**: the plugin spawns no player and has no volume of its own. When the delivery wants a cue, `notify` carries the resolved `.wav` file as the freedesktop `sound-file` hint, so the notification service decides whether it plays, at which volume, and whether Focus silences it. `cueFormat` is `'wav'`, so the Host swaps the shipped `.ogg` cue for its `.wav` sibling before the hint is built; the backend has no `playCue`.

**Known limitations**: needs a libnotify-compatible `notify-send` and a running notification daemon (mako/dunst/quickshell, etc.); needs access to the session D-Bus (systemd user units usually carry the environment already); a daemon that ignores the hint — mako, for example — plays no cue at all, because playback now belongs to the platform rather than to the plugin; `linux/icons.ts` resolves an icon theme name to the largest PNG under hicolor, and only when that fails is the name handed to the daemon.

## 5. macOS

`src/platform/darwin/index.ts` runs the system `osascript`; the pure AppleScript builder is `darwin/script.ts`, and `darwin/sounds.ts` installs the cues. It ships no helper, bundle or binary, and the plugin installs nothing except the cue files it copies into `~/Library/Sounds`.

**Notification**: `osascript -e 'display notification "<body>" with title "<title>"[ subtitle "<appName>"][ sound name "<name>"]'`; `escapeAppleScript` flattens control characters into one space and escapes backslashes and double quotes, so the statement stays one `-e` argument. `display notification` has no application-name parameter: the popup is attributed to the `osascript` host and `appName` goes into `subtitle`. An AppleScript notification carries no custom image, so `icon`, `iconError` and `iconAttention` are Linux-only.

**Sound**: the notification names its cue. The backend implements `installCues`: at activation `installNotificationSounds` (in `darwin/sounds.ts`) copies each resolved cue into `~/Library/Sounds/dsh-attentive-<completed|attention|error>.<ext>` and the AppleScript names it, so macOS itself decides how Focus treats the popup and its sound. A user-configured file the system can decode (`.wav`, `.aiff`, `.aif`, `.mp3`, `.m4a`) is copied the same way; a failed copy or an unsupported format falls back to the system sounds Glass / Ping / Basso. The backend has no `playCue` and never runs `afplay`; the plugin has no volume of its own, and the sound follows the system alert volume. `cueFormat` is `'wav'`, so the Host swaps the shipped `.ogg` cue for its `.wav` sibling before installing it.

**Known limitations**: macOS 14 or newer is required; the popup is attributed to Script Editor and clicking it opens Script Editor; no custom notification icon; a sound name is resolved from the sound library, so files copied into `~/Library/Sounds` are not removed when the plugin is uninstalled, and a name macOS cannot resolve leaves the popup silent; the system's notification permission is visible only through the `osascript` exit code.

## 6. Windows

`src/platform/win32/index.ts` starts one PowerShell per operation (`-NoProfile -NonInteractive`, plus `-ExecutionPolicy Bypass -Command` for notifications); the pure script builders are in `win32/script.ts`.

**Notification**: one `toastScript` carries both delivery paths:

1. Preferred WinRT toast: `ToastNotificationManager` + `XmlDocument.LoadXml` + `CreateToastNotifier(POWERSHELL_APP_ID)`; text nodes are escaped by `escapeXml` for `& < > " '`.
2. When WinRT is unavailable (Windows 8, Server Core, a locked-down host) it falls back to .NET's `NotifyIcon.ShowBalloonTip(timeoutMs, title, body, 'Info')`, then `Start-Sleep -Milliseconds 8000` so the balloon-owning process lives long enough for Windows to draw it, and then `Dispose()`.

The script sets `$ErrorActionPreference = 'Stop'`; success of either the toast or the balloon exits 0 normally, and only when both fail is it non-zero. `POWERSHELL_APP_ID` is the Start Menu AppUserModelID that PowerShell has already registered:

```text
{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe
```

**Sound**: `.wav` uses `(New-Object Media.SoundPlayer '<path>').PlaySync()`; anything else uses `[System.Media.SystemSounds]::Asterisk.Play()`. Playback runs at mixer level: there is no per-file volume to set, and resampling is not worth it. `cueFormat` is `'wav'`.

**Known limitations**: the toast is attributed to PowerShell's AppID, not DSH's own app name/icon; Focus Assist is left to the system and is not read by the plugin; the balloon path needs a fixed 8-second sleep, so the notification process lives that long and the `sent` log is delayed accordingly (the sound is unaffected, since it runs in parallel with the notification).

## 7. Adding a fourth platform

Adding a platform is “one new implementation + three wiring points + assets/manifest”, and needs no change to turn logic. In order:

| Step | File | Action |
| --- | --- | --- |
| 1 | `src/platform/types.ts` | Add a member to `PlatformId`; extend `BackendOptions` if a new per-call parameter is needed |
| 2 | `src/platform/<id>/index.ts` | Export `createXBackend(overrides?)` implementing `DesktopBackend`; keep the pure argv/script builders in sibling files of the same directory so machines without that OS can unit-test them; use only `run/killAll` and never import `node:child_process` directly |
| 3 | `src/platform/index.ts` | `export { createXBackend }` and add a `case` to the `switch` in `createBackend`; an unknown platform still falls back to Linux |
| 4 | `src/platform/<id>/` | Set `cueFormat`; implement `installCues` when the platform names the cue (see `darwin/sounds.ts`) and `prepareIcons` when it shows a custom icon (see `linux/icons.ts`). Do not add a platform branch above the backend |
| 5 | `src/delivery.ts` | Wiring a config value in is needed only when a new `BackendOptions` field is added; an ordinary platform is untouched |
| 6 | `package.json` | Add the platform name to `dsh.bundle.platforms`; add to `keywords` as needed; `files` needs no change (`dist` is included wholesale) |
| 7 | `test/platform.test.js` | Cover notify, `playCue` when the platform has one, and dispose with the fake executables in `SCRATCH`; add one line to the `createBackend` dispatch assertion |
| 8 | Documentation | This document, the platform column of `docs/configuration.md`, and the platform matrix in the README |

Constraints: the platform directory name matches the `process.platform` value (the precedents are `darwin`, `win32`, `linux`); its `index.ts` is the only entry point, and `createBackend` statically imports the three implementations in `src/platform/index.ts`, so a new implementation must be statically exported too; sibling platform directories do not import one another (`guarded()` has one copy each in macOS/Windows, deliberately). A platform that shows a custom icon implements `prepareIcons`; a platform that names its cue implements `installCues`. If a shared helper grows a platform branch, move the whole rule into the directory it belongs to.

## 8. Platform capability matrix

| Capability | Linux | macOS | Windows |
| --- | --- | --- | --- |
| Popup command | `notify-send` (configurable) | `osascript` | PowerShell (WinRT toast → balloon) |
| Cue delivery | `sound-file` hint in `notify-send`; the notification service plays it | `sound name` in the AppleScript; the notification service plays it | `SoundPlayer` after the popup, system Asterisk for non-WAV |
| Cue format | `wav` (`.ogg`→`.wav` before the hint) | `wav` (`.ogg`→`.wav`; installed by name in `~/Library/Sounds`) | `wav` (`.ogg`→`.wav`) |
| Custom icon | Yes | No | No |
| Cue volume | system: the notification service / desktop mixer | system: alert volume | system: mixer |
| `appName` | `-a` | `subtitle` | ignored |
| `timeoutMs` | `-t` | ignored | balloon only |
| Extra installation needed | libnotify + notification daemon | none (`osascript` ships with the system; macOS 14+) | none (PowerShell ships with the system) |

## 9. Where to start troubleshooting

The backend only hands facts to `delivery.ts`: the log lines `sent`/`failed`/`spawn-failed`/`sound-*` are the way in. On macOS, check that `~/Library/Sounds/dsh-attentive-<completed|attention|error>.wav` exists and that the system has granted notification permission; a sound name macOS cannot resolve leaves the popup silent. On Linux, a daemon that ignores the `sound-file` hint (mako, for instance) plays no cue at all; that is the platform's decision, not a plugin failure. The platform commands themselves write no log and do not retry; one failed call is one failure, and the next notification spawns again. The Feishu channel reuses `run()`, and its failure lines are `connector-*`, fully independent of the desktop channel. The `debugLog` field table is in `docs/modules.md`.

Next: `docs/client.md` covers the browser half's heartbeat, panel, and connector gating.
