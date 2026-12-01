# Cross-platform backends

English | [中文](/docs/platform.zh.md)

This document answers: how the Host half hands a notification to the operating system without depending on the browser, what commands each of the three platforms runs, why `run()` is written the way it is, and which files to change to add a fourth platform. Everything above `DesktopBackend` (turn decisions, copy, presence) is platform-independent.

## 1. The `DesktopBackend` contract

`src/platform/types.ts` defines the single interface, and `src/platform/index.ts` picks one implementation by `process.platform`:

| Member | Signature | Description |
| --- | --- | --- |
| `id` | `PlatformId` | `'linux' \| 'darwin' \| 'win32'` |
| `cueFormat` | `CueFormat` | `'any'` can play `.ogg`; `'wav'` plays only uncompressed audio, and the Host swaps in the `.wav` file with the same name |
| `notify` | `(request: NotificationRequest, options: BackendOptions) => Promise<DeliveryResult>` | Pops one notification |
| `dndEnabled` | `(options: BackendOptions) => Promise<DndProbeResult>` | Reads do-not-disturb; `on: false` when it cannot answer |
| `playCue` | `(file: string, volume: number, options: BackendOptions) => Promise<DeliveryResult>` | Plays the sound cue |
| `dispose` | `() => void` | Kills the child processes this backend still holds |

- **Never throw, never reject**: every method returns a result object; the caller `delivery.ts` interprets it and writes the log. A synchronous `spawn` failure in `run()` is also turned into `RunResult.error`, and the platform layer then catches pure-function throws with `guarded()` (macOS/Windows) or directly with `delivered()` (Linux).
- `DeliveryResult`: `{ ok, code?, signal?, detail?, unsupported? }`; `code` is the child process exit code, `signal` the terminating signal, and `detail` a one-line note for the log.
- `DndProbeResult`: `{ on, probe, failure? }`; `probe` is the probe identity (`qs`/`defaults`/`reg`), and `failure` appears only when there is no way to answer at all. `on` is `true` only when the platform **explicitly answers that it is on**: an unreadable value is treated as “not enabled”, since one extra sound is better than wrongly silencing.
- Of `BackendOptions`, only Linux reads `command`/`dndCommand`/`player` today; macOS/Windows ignore them.
- `NotificationRequest`: `{ title, body, icon, appName, urgency, timeoutMs }`, where the title and body have already been flattened to single-line plain text by the layer above.

## 2. `run()` and `killAll()`

`src/platform/run.ts` is the only file in the platform layer that imports `node:child_process` (`spawn`) **at runtime**; the Feishu connector also reuses it to run `lark-cli`, so the platform layer and the additional channel share the same spawn/capture/cleanup semantics. It is responsible for three things:

1. **Spawn without throwing**: a synchronous exception from `spawn()` is caught and returns `{ code: null, signal: null, error }`; `child.on('error')` and `child.on('close')` both feed into the same `settle`, which resolves only once.
2. **Bounded capture**: `RunCapture` truncates stdout/stderr by character count; streams that were not requested use `'ignore'`, so large output never lands in memory. The output of the sound/notification commands only feeds the debug log, so its full content is not needed.
3. **Track live child processes**: every child is added to the caller's `Set<ChildProcess>` and removed when it settles; `dispose()` calls `killAll(children)` to kill the still-running processes and empty the set.

Limits passed by each backend: Linux notify `stderr: 2000`, DND `stdout: 200`; macOS notify/DND are of the same order; Windows notify `stderr: 2000`, DND `stdout: 2000` (registry output spans several lines). These numbers affect only log verbosity, not the exit-code judgment.

## 3. How one delivery unfolds in the platform layer

After calling `backend.notify(request, backendOptions)`, `delivery.notify` does **not await**: it returns immediately, the platform process runs in the background, and its exit is logged by `.then`; the sound is spawned independently right after, so a slow popup command never holds the sound back. A success/failure in the platform layer has only four outcomes:

| Outcome | Produced at | `DeliveryResult` shape | Typical log |
| --- | --- | --- | --- |
| Synchronous throw | Command builder or pure function | None produced; `delivery` catches it | `spawn-failed` / `sound-spawn-failed` |
| Cannot start | The `spawn` exception in `run()` | `code: null, error: '...'` | `failed` (Linux) / `sent` with `code: null` (macOS/Windows) |
| Ran to completion but non-zero | Child process exit | `ok: false, code, signal, detail: stderr` | `sent` (notification); `sound-failed` (sound) |
| Nothing to run at all | E.g. Linux with no player | `ok: false, unsupported: true, detail` | The sound path records `sound-failed` and does not spawn |

`dndEnabled` has its own failure semantics: a `run` that cannot start, a non-zero exit, or unrecognizable output all return `on: false` plus `failure`, and `delivery` records `dnd-probe-failed` and then plays as usual. The do-not-disturb judgment must never go silent because a probe failed.

Platform tests must not touch a real desktop: `test/platform.test.js` creates `SCRATCH` with `mkdtempSync`, writes fake `/bin/sh` executables, and points `createDarwinBackend({ osascript, defaults, afplay })` / `createWindowsBackend({ powershell, reg })` at them; the pure argv/AppleScript/PowerShell builders assert strings directly and need no matching OS.

## 4. Linux

Linux is the reference implementation, and the argv builders in `src/platform/linux.ts` are also cited directly by tests and the README.

**Notification**: `notify-send` by default; `command` can swap the executable or an absolute path. The argv shape:

```text
-a <appName> -u <urgency> -t <timeoutMs> [-i <icon>] -- <title> <body>
```

`-t` takes `Math.floor(timeoutMs)`; `--` ends option parsing, so a body starting with `-` is not taken as an argument; when `icon` is empty, `-i` is omitted.

**Do-not-disturb**: runs `DEFAULT_DND_COMMAND` by default, namely `qs ipc -c caelestia --any-display call notifs isDndEnabled`. `--any-display` is required: the Host process is not a Wayland client, and without a display argument quickshell's IPC cannot find an instance. `parseDndOutput` treats only `true/1/yes/on/enabled` (case- and whitespace-insensitive) as on.

> `dndCommand` means “replace the probe **executable**”, not a whole command line with arguments: once set, it runs as `spawn(dndCommand, [])` with an empty argument list. To pass arguments, write a wrapper script and set that as the value.

**Player**: the `PLAYERS` table, in order, is `paplay`, `pw-play`, `ffplay`, `mpv`, `aplay`; `pickPlayer(env)` scans every directory in `PATH` and returns the first matching name, cached inside the backend. A non-empty `player` is used directly (existence is not verified). The volume is clamped to 0..1 first, then converted per player:

| Player | Arguments |
| --- | --- |
| `paplay` | `--volume=<round(v*65536)> <file>` |
| `pw-play` | `--volume=<v to two decimal places> <file>` |
| `ffplay` | `-nodisp -autoexit -loglevel quiet -volume <round(v*100)> <file>` |
| `mpv` | `--no-video --really-quiet --volume=<round(v*100)> <file>` |
| `aplay` | `-q <file>` (takes no volume) |

An unknown player name gets only the file path; with no usable player `playCue` returns `{ ok: false, unsupported: true, detail: 'no audio player' }`, popping nothing and reporting nothing. `cueFormat` is `'any'`, so the host does not swap `.ogg` for `.wav`.

**Known limitations**: needs a libnotify-compatible `notify-send` and a running notification daemon (mako/dunst/quickshell, etc.); needs access to the session D-Bus (systemd user units usually carry the environment already); the built-in DND recognizes only the caelestia/quickshell IPC; a custom `dndCommand` cannot take arguments; `aplay` has no volume control; an icon theme name is first resolved to the largest PNG under hicolor, and only when that fails is the name handed to the daemon.

## 5. macOS

`src/platform/darwin.ts` calls only the bundled `osascript`, `defaults`, and `afplay`, and installs nothing.

**Notification**: `osascript -e '<AppleScript>'`, with the script generated by `appleScriptFor`:

```applescript
display notification "<body>" with title "<title>" subtitle "<appName>"
```

`appName` can only go into `subtitle`—`display notification` has no application-name parameter, and Notification Center always attributes the popup to the `osascript` that invoked it. `request.icon` is ignored entirely: an AppleScript notification cannot carry a custom image, only a signed helper bundle (such as terminal-notifier) can. All text goes through `escapeAppleScript`: control characters collapse to spaces, `\` → `\\`, and `"` → `\"`.

**Do-not-disturb**: `defaults -currentHost read com.apple.notificationcenterui doNotDisturb`, and `parseDndDefaults` recognizes only `1/true/yes/on/enabled`. An unreadable value, a non-zero exit, or an unrecognized value is always `on: false` (fail open).

**Sound**: `afplay -v <0..1 to two decimal places> <file>`; `AFPLAY_EXTENSIONS` lists only `wav/aiff/aif/mp3/m4a`. Feeding it `.ogg` fails, so `cueFormat: 'wav'` makes the Host swap `sounds/*.ogg` for the same-named `.wav`; without a `.wav` sibling it falls back to `osascript -e beep`, so at least the system alert still sounds.

**Known limitations**: the notification icon cannot be customized; a notification may be swallowed by the system's Notification Center permission or by a Focus mode, and the plugin only sees the `osascript` exit code; `DarwinOverrides.env` is currently reserved for a future `terminal-notifier` lookup, and no code reads it; `cueFormat: 'wav'` means that if a user explicitly configures an `.ogg` with no `.wav` sibling in the package, it becomes a beep instead of the original sound.

## 6. Windows

`src/platform/win32.ts` starts one PowerShell per operation (`-NoProfile -NonInteractive`, plus `-ExecutionPolicy Bypass -Command` for notifications), or uses `reg query` to read the registry.

**Notification**: one `toastScript` carries both delivery paths:

1. Preferred WinRT toast: `ToastNotificationManager` + `XmlDocument.LoadXml` + `CreateToastNotifier(POWERSHELL_APP_ID)`; text nodes are escaped by `escapeXml` for `& < > " '`.
2. When WinRT is unavailable (Windows 8, Server Core, a locked-down host) it falls back to .NET's `NotifyIcon.ShowBalloonTip(timeoutMs, title, body, 'Info')`, then `Start-Sleep -Milliseconds 8000` so the balloon-owning process lives long enough for Windows to draw it, and then `Dispose()`.

The script sets `$ErrorActionPreference = 'Stop'`; success of either the toast or the balloon exits 0 normally, and only when both fail is it non-zero. `POWERSHELL_APP_ID` is the Start Menu AppUserModelID that PowerShell has already registered:

```text
{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe
```

**Do-not-disturb**: `reg query HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Notifications\Settings /v NOC_GLOBAL_SETTING_TOASTS_ENABLED`. This is the “toast global switch”, which points the opposite way from do-not-disturb: `REG_DWORD 0x0` means toasts are off, that is, do-not-disturb is on → `parseToastsEnabled` returns `true`; `0x1` returns `false`; any other value returns `undefined`, which the caller records as a failed probe and still plays the sound. **Focus Assist levels such as “Alarms only / Priority only” do not map exactly to this registry value**, so the DND judgment on Windows covers only “toasts globally turned off”.

**Sound**: `.wav` uses `(New-Object Media.SoundPlayer '<path>').PlaySync()`; anything else uses `[System.Media.SystemSounds]::Asterisk.Play()`. `volume` is deliberately dropped: Windows has no per-file volume, playback runs at mixer level, and resampling is not worth it. `cueFormat` is `'wav'`.

**Known limitations**: the toast is attributed to PowerShell's AppID, not DSH's own app name/icon; Focus Assist is covered only for the global switch; when the registry value is absent or rewritten by policy the probe fails and the sound still plays; the balloon path needs a fixed 8-second sleep, so the notification process lives that long and the `sent` log is delayed accordingly (the sound is unaffected, since it runs in parallel with the notification); `volume` has no effect.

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
| 7 | `test/platform.test.js` | Cover notify/DND/playCue/dispose with the fake executables in `SCRATCH`; add one line to the `createBackend` dispatch assertion |
| 8 | Documentation | This document, the platform column of `docs/configuration.md`, and the platform matrix in the README |

Constraints: the platform file name matches the `process.platform` value (the precedents are `darwin`, `win32`, `linux`); `createBackend` statically imports the three implementations in `src/platform/index.ts`, so a new implementation must be statically exported too; sibling platform files do not import one another (`guarded()` has one copy each in macOS/Windows, deliberately). If a new platform's `notify` needs an icon, first check whether the shape of the path/theme name that `iconFor` produces is one it accepts.

## 8. Platform capability matrix

| Capability | Linux | macOS | Windows |
| --- | --- | --- | --- |
| Popup command | `notify-send` (configurable) | `osascript` | PowerShell (WinRT toast → balloon) |
| DND probe | `qs ipc ... isDndEnabled` (replaceable) | `defaults read ... doNotDisturb` | `reg query ... TOASTS_ENABLED` |
| Sound playback | `paplay`/`pw-play`/`ffplay`/`mpv`/`aplay` | `afplay`, `beep` on failure | `SoundPlayer`, system Asterisk for non-WAV |
| Sound format | `any` (`.ogg`) | `wav` (`.ogg`→`.wav`) | `wav` (`.ogg`→`.wav`) |
| Custom icon | Yes | No | No |
| Volume | Yes | Yes | No |
| `appName` | `-a` | `subtitle` | ignored |
| `timeoutMs` | `-t` | ignored | balloon only |
| Extra installation needed | libnotify + notification daemon | none | none (PowerShell ships with the system) |

## 9. Where to start troubleshooting

The backend only hands facts to `delivery.ts`: the log lines `sent`/`failed`/`spawn-failed`/`sound-*`/`dnd-probe-failed` are the way in. The platform commands themselves write no log and do not retry; one failed call is one failure, and the next notification spawns again. The Feishu channel reuses `run()`, and its failure lines are `connector-*`, fully independent of the desktop channel. The `debugLog` field table is in `docs/modules.md`.

Next: `docs/client.md` covers the browser half's heartbeat, panel, and connector gating.
