# Cross-platform backends

English | [中文](/docs/platform.zh.md)

This document answers: how the Host half hands a notification to the operating system without depending on the browser, what commands each of the three platforms runs, why `run()` is written the way it is, and which files to change to add a fourth platform. Everything above `DesktopBackend` (turn decisions, copy, presence) is platform-independent.

## 1. The `DesktopBackend` contract

`src/platform/types.ts` defines the single interface, and `src/platform/index.ts` picks one implementation by `process.platform`:

| Member | Signature | Description |
| --- | --- | --- |
| `id` | `PlatformId` | `'linux' \| 'darwin' \| 'win32'` |
| `cueFormat` | `CueFormat` | `'any'` can play `.ogg`; `'wav'` plays only uncompressed audio, and the Host swaps in the `.wav` file with the same name |
| `soundInNotification` | `boolean` (optional) | `true` when `notify` also delivers the cue; the caller then skips `playCue`, and macOS itself applies Focus to it |
| `notify` | `(request: NotificationRequest, options: BackendOptions) => Promise<DeliveryResult>` | Pops one notification |
| `playCue` | `(file: string, volume: number, options: BackendOptions) => Promise<DeliveryResult>` | Plays the sound cue |
| `dispose` | `() => void` | Kills the child processes this backend still holds |

- **Never throw, never reject**: every method returns a result object; the caller `delivery.ts` interprets it and writes the log. A synchronous `spawn` failure in `run()` is also turned into `RunResult.error`, and the platform layer then catches pure-function throws with `guarded()` (macOS/Windows) or directly with `delivered()` (Linux).
- `DeliveryResult`: `{ ok, code?, signal?, detail?, unsupported? }`; `code` is the child process exit code, `signal` the terminating signal, and `detail` a one-line note for the log.
- Of `BackendOptions`, only Linux reads `command`/`player` today; macOS/Windows ignore them.
- **Sound-carrying backends**: when `soundInNotification` is `true`, the cue belongs to the notification; `delivery.ts` fills `cue`, `withSound` and `soundName` in `NotificationRequest` and does not call `playCue` for that delivery. The platform decides whether Focus silences it.
- `NotificationRequest`: `{ title, body, icon, appName, urgency, timeoutMs }` plus `cue`, `withSound` and `soundName`, which only a sound-carrying backend reads; the title and body have already been flattened to single-line plain text by the layer above.

## 2. `run()` and `killAll()`

`src/platform/run.ts` is the only file in the platform layer that imports `node:child_process` (`spawn`) **at runtime**; the Feishu connector also reuses it to run `lark-cli`, so the platform layer and the additional channel share the same spawn/capture/cleanup semantics. It is responsible for three things:

1. **Spawn without throwing**: a synchronous exception from `spawn()` is caught and returns `{ code: null, signal: null, error }`; `child.on('error')` and `child.on('close')` both feed into the same `settle`, which resolves only once.
2. **Bounded capture**: `RunCapture` truncates stdout/stderr by character count; streams that were not requested use `'ignore'`, so large output never lands in memory. The output of the sound/notification commands only feeds the debug log, so its full content is not needed.
3. **Track live child processes**: every child is added to the caller's `Set<ChildProcess>` and removed when it settles; `dispose()` calls `killAll(children)` to kill the still-running processes and empty the set.

Limits passed by each backend: notify `stderr: 2000` on all three platforms, and the same limit on every player/sound command. These numbers affect only log verbosity, not the exit-code judgment.

## 3. How one delivery unfolds in the platform layer

After calling `backend.notify(request, backendOptions)`, `delivery.notify` does **not await**: it returns immediately, the platform process runs in the background, and its exit is logged by `.then`; the sound is spawned independently right after unless the backend carries it inside the notification, so a slow popup command never holds the sound back. A success/failure in the platform layer has only four outcomes:

| Outcome | Produced at | `DeliveryResult` shape | Typical log |
| --- | --- | --- | --- |
| Synchronous throw | Command builder or pure function | None produced; `delivery` catches it | `spawn-failed` / `sound-spawn-failed` |
| Cannot start | The `spawn` exception in `run()` | `code: null, error: '...'` | `failed` (Linux) / `sent` with `code: null` (macOS/Windows) |
| Ran to completion but non-zero | Child process exit | `ok: false, code, signal, detail: stderr` | `sent` (notification); `sound-failed` (sound) |
| Nothing to run at all | E.g. Linux with no player | `ok: false, unsupported: true, detail` | The sound path records `sound-failed` and does not spawn |

Platform tests must not touch a real desktop: `test/platform.test.js` creates `SCRATCH` with `mkdtempSync`, writes fake `/bin/sh` executables, and points `createDarwinBackend({ osascript, afplay })` / `createWindowsBackend({ powershell })` at them; the pure argv/AppleScript/PowerShell builders assert strings directly and need no matching OS.

## 4. Linux

Linux is the reference implementation, and the argv builders in `src/platform/linux.ts` are also cited directly by tests and the README.

**Notification**: `notify-send` by default; `command` can swap the executable or an absolute path. The argv shape:

```text
-a <appName> -u <urgency> -t <timeoutMs> [-i <icon>] -- <title> <body>
```

`-t` takes `Math.floor(timeoutMs)`; `--` ends option parsing, so a body starting with `-` is not taken as an argument; when `icon` is empty, `-i` is omitted.

**Player**: the `PLAYERS` table, in order, is `paplay`, `pw-play`, `ffplay`, `mpv`, `aplay`; `pickPlayer(env)` scans every directory in `PATH` and returns the first matching name, cached inside the backend. A non-empty `player` is used directly (existence is not verified). The volume is clamped to 0..1 first, then converted per player:

| Player | Arguments |
| --- | --- |
| `paplay` | `--volume=<round(v*65536)> <file>` |
| `pw-play` | `--volume=<v to two decimal places> <file>` |
| `ffplay` | `-nodisp -autoexit -loglevel quiet -volume <round(v*100)> <file>` |
| `mpv` | `--no-video --really-quiet --volume=<round(v*100)> <file>` |
| `aplay` | `-q <file>` (takes no volume) |

An unknown player name gets only the file path; with no usable player `playCue` returns `{ ok: false, unsupported: true, detail: 'no audio player' }`, popping nothing and reporting nothing. `cueFormat` is `'any'`, so the host does not swap `.ogg` for `.wav`.

**Known limitations**: needs a libnotify-compatible `notify-send` and a running notification daemon (mako/dunst/quickshell, etc.); needs access to the session D-Bus (systemd user units usually carry the environment already); `aplay` has no volume control; an icon theme name is first resolved to the largest PNG under hicolor, and only when that fails is the name handed to the daemon.

## 5. macOS

`src/platform/darwin.ts` prefers the bundled helper `src/macos/bin/dsh-attentive-notify` and falls back to the system `osascript` and `afplay` only when that file is missing. The helper is a universal (arm64 + x86_64) binary, ad-hoc signed and built from `src/macos/helper/`; it needs no Apple certificate, and end users need neither Xcode nor a developer account. The npm package ships `src/macos/`, so installing the plugin adds nothing to the machine on macOS 14 or newer.

**Helper build**: the source is `src/macos/helper/main.swift`, `BundleIdentifierHook.h`/`.m`, `Info.plist` and `build.sh`; `pnpm run macos-helper` compiles both architectures, merges them with `lipo` and ad-hoc signs the result into `src/macos/bin/dsh-attentive-notify`, which is committed. Building needs macOS plus the command line tools (`swiftc`, `clang`, `lipo`, `codesign`); users never run it.

**Notification**: the helper is spawned as `dsh-attentive-notify --title <title> --subtitle <appName> --message <body> --sender com.apple.ScriptEditor2 [--sound <name>] [--icon <path>]`. It posts through the deprecated legacy `NSUserNotification` API, swizzles the main bundle identifier to `com.apple.ScriptEditor2` (the same attribution the `osascript` path has) and sets each notification's image with the private `_identityImage` key. Notification Center therefore attributes the popup to Script Editor, and clicking it opens Script Editor. `request.icon` is passed only when it is an absolute file path, so the three outcome icons are the only images the plugin can choose.

**Sound**: the notification carries the cue itself. At activation `installNotificationSounds` copies each resolved cue into `~/Library/Sounds/dsh-attentive-<completed|attention|error>.<ext>` and the helper receives the sound name. A user-configured file the system can decode (`.wav`, `.aiff`, `.aif`, `.mp3`, `.m4a`) is copied the same way; a failed copy or an unsupported format falls back to the system sounds Glass / Ping / Basso. macOS itself decides how Focus treats the popup and the sound, so this path does not run `afplay`; `volume` has no effect on a notification sound, which follows the system alert volume.

**Fallback**: when the helper is missing (a source checkout that never ran `pnpm run macos-helper`, or a stripped install), the backend keeps the previous behavior: `osascript -e 'display notification ...'` with `escapeAppleScript` flattening control characters and escaping backslashes and double quotes, and `afplay -v <0..1> <file>` with the `.wav` sibling swap and `osascript -e beep` for a format `afplay` cannot decode. This path carries no custom icon; the popup still goes through Notification Center (so macOS applies Focus to it), while the cue is played by `afplay` and is not silenced by Focus.

**Known limitations**: macOS 14 or newer is required; the helper depends on a deprecated API and the private `_identityImage` key, so a future macOS may break it; the fallback path is chosen only at activation when the helper is missing, not at delivery time; the popup is attributed to Script Editor and clicking it opens Script Editor; only the three outcome icons are available, not an arbitrary image per notification; sounds copied into `~/Library/Sounds` are not removed when the plugin is uninstalled; the system's notification permission and every delivery failure are visible only through the helper's exit code.

## 6. Windows

`src/platform/win32.ts` starts one PowerShell per operation (`-NoProfile -NonInteractive`, plus `-ExecutionPolicy Bypass -Command` for notifications).

**Notification**: one `toastScript` carries both delivery paths:

1. Preferred WinRT toast: `ToastNotificationManager` + `XmlDocument.LoadXml` + `CreateToastNotifier(POWERSHELL_APP_ID)`; text nodes are escaped by `escapeXml` for `& < > " '`.
2. When WinRT is unavailable (Windows 8, Server Core, a locked-down host) it falls back to .NET's `NotifyIcon.ShowBalloonTip(timeoutMs, title, body, 'Info')`, then `Start-Sleep -Milliseconds 8000` so the balloon-owning process lives long enough for Windows to draw it, and then `Dispose()`.

The script sets `$ErrorActionPreference = 'Stop'`; success of either the toast or the balloon exits 0 normally, and only when both fail is it non-zero. `POWERSHELL_APP_ID` is the Start Menu AppUserModelID that PowerShell has already registered:

```text
{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe
```

**Sound**: `.wav` uses `(New-Object Media.SoundPlayer '<path>').PlaySync()`; anything else uses `[System.Media.SystemSounds]::Asterisk.Play()`. `volume` is deliberately dropped: Windows has no per-file volume, playback runs at mixer level, and resampling is not worth it. `cueFormat` is `'wav'`.

**Known limitations**: the toast is attributed to PowerShell's AppID, not DSH's own app name/icon; Focus Assist is left to the system and is not read by the plugin; the balloon path needs a fixed 8-second sleep, so the notification process lives that long and the `sent` log is delayed accordingly (the sound is unaffected, since it runs in parallel with the notification); `volume` has no effect.

## 7. Adding a fourth platform

Adding a platform is “one new implementation + three wiring points + assets/manifest”, and needs no change to turn logic. In order:

| Step | File | Action |
| --- | --- | --- |
| 1 | `src/platform/types.ts` | Add a member to `PlatformId`; extend `BackendOptions` if a new per-call parameter is needed |
| 2 | `src/platform/<id>.ts` | Export `createXBackend(overrides?)` implementing `DesktopBackend`; export the pure argv/script builders separately so machines without that OS can unit-test them; use only `run/killAll` and never import `node:child_process` directly |
| 3 | `src/platform/index.ts` | `export { createXBackend }` and add a `case` to the `switch` in `createBackend`; an unknown platform still falls back to Linux |
| 4 | `src/cues.ts` / `src/icons.ts` | Decide `cueFormat` (whether `.wav` is needed); decide whether the icon can be customized (if not, ignore `icon`) |
| 5 | `src/delivery.ts` | Wiring a config value in is needed only when a new `BackendOptions` field is added; an ordinary platform is untouched |
| 6 | `package.json` | Add the platform name to `dsh.bundle.platforms`; add to `keywords` as needed; `files` needs no change (`dist` is included wholesale) |
| 7 | `test/platform.test.js` | Cover notify/playCue/dispose with the fake executables in `SCRATCH`; add one line to the `createBackend` dispatch assertion |
| 8 | Documentation | This document, the platform column of `docs/configuration.md`, and the platform matrix in the README |

Constraints: the platform file name matches the `process.platform` value (the precedents are `darwin`, `win32`, `linux`); `createBackend` statically imports the three implementations in `src/platform/index.ts`, so a new implementation must be statically exported too; sibling platform files do not import one another (`guarded()` has one copy each in macOS/Windows, deliberately). If a new platform's `notify` needs an icon, first check whether the shape of the path/theme name that `iconFor` produces is one it accepts.

## 8. Platform capability matrix

| Capability | Linux | macOS | Windows |
| --- | --- | --- | --- |
| Popup command | `notify-send` (configurable) | `dsh-attentive-notify` helper (`osascript` fallback) | PowerShell (WinRT toast → balloon) |
| Sound playback | `paplay`/`pw-play`/`ffplay`/`mpv`/`aplay` | named notification sound from the helper (`afplay`/`beep` in the fallback) | `SoundPlayer`, system Asterisk for non-WAV |
| Sound format | `any` (`.ogg`) | `wav` (`.ogg`→`.wav`; installed by name in `~/Library/Sounds`) | `wav` (`.ogg`→`.wav`) |
| Custom icon | Yes | Yes (the three outcome icons) | No |
| Volume | Yes | No (system alert volume; `afplay` fallback only) | No |
| `appName` | `-a` | `subtitle` | ignored |
| `timeoutMs` | `-t` | ignored | balloon only |
| Extra installation needed | libnotify + notification daemon | none (helper bundled; macOS 14+) | none (PowerShell ships with the system) |

## 9. Where to start troubleshooting

The backend only hands facts to `delivery.ts`: the log lines `sent`/`failed`/`spawn-failed`/`sound-*` are the way in. If custom icons or the named notification sound are missing, check that `src/macos/bin/dsh-attentive-notify` exists, because a missing helper silently falls back to `osascript` + `afplay`. The platform commands themselves write no log and do not retry; one failed call is one failure, and the next notification spawns again. The Feishu channel reuses `run()`, and its failure lines are `connector-*`, fully independent of the desktop channel. The `debugLog` field table is in `docs/modules.md`.

Next: `docs/client.md` covers the browser half's heartbeat, panel, and connector gating.
