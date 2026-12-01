/**
 * Windows backend: one PowerShell script per action, `reg query` for
 * do-not-disturb, and `System.Media.SoundPlayer` for the cue.
 *
 * Windows has no `notify-send` equivalent, so a notification is one PowerShell
 * process that first tries the WinRT toast API (notification centre, Focus
 * Assist aware) and then falls back to the legacy tray balloon that still
 * exists on Windows 8 and Server Core. Exit code 0 means "delivered", because
 * the toast API reports a queued notification through an exception rather than
 * a return value.
 */

import type { ChildProcess } from 'node:child_process'

import { killAll, run, type RunResult } from './run.ts'
import type {
  BackendOptions, CueFormat, DeliveryResult, DesktopBackend, DndProbeResult, NotificationRequest,
} from './types.ts'

/** Executable names this backend runs; tests point them at fakes. */
export interface WindowsCommands {
  /** Runs every toast, balloon and sound command. */
  powershell: string
  /** Reads the notification settings registry value. */
  reg: string
}

/** Everything `createWindowsBackend` accepts. */
export type WindowsOverrides = Partial<WindowsCommands>

/** Flags every PowerShell invocation carries: no profile, no prompts. */
const POWERSHELL_FLAGS = ['-NoProfile', '-NonInteractive']

/**
 * The AppUserModelID Windows already registers for Windows PowerShell.
 *
 * A `-Command` script has no packaged identity of its own, so this Start Menu
 * shortcut ID is the only one Windows will show a toast for.
 */
export const POWERSHELL_APP_ID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'

/** Registry key holding the per-user notification switches. */
const TOASTS_KEY = 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings'

/** Registry value that turns toast notifications off globally. */
const TOASTS_VALUE = 'NOC_GLOBAL_SETTING_TOASTS_ENABLED'

/** Played instead of a file when the cue is not a WAV `SoundPlayer` can read. */
const SYSTEM_SOUND_COMMAND = '[System.Media.SystemSounds]::Asterisk.Play()'

/**
 * Escape one value for a PowerShell single-quoted string.
 *
 * Inside `'…'` PowerShell reads every character literally; the only escape is a
 * doubled apostrophe. The caller keeps the surrounding quotes itself, because
 * one of them embeds the value in a larger command line.
 *
 * @param text - raw text such as a file path or a notification title.
 * @returns the text with every `'` doubled.
 */
export function powerShellQuote(text: string): string {
  const raw = typeof text === 'string' ? text : ''
  return raw.replace(/'/g, "''")
}

/** XML entities the toast document needs; the five XML specials. */
const XML_ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

/**
 * Escape one text node of the toast XML.
 *
 * The XML document is handed to `XmlDocument.LoadXml`, so markup characters in
 * a model-written title or body must not reach it as markup.
 *
 * @param text - raw text from a notification request.
 * @returns the text with `& < > " '` turned into entities.
 */
export function escapeXml(text: string): string {
  const raw = typeof text === 'string' ? text : ''
  return raw.replace(/[&<>"']/g, (character) => XML_ENTITIES[character] ?? character)
}

/**
 * Flatten text to the single line both notification surfaces display.
 *
 * @param text - raw text.
 * @returns the text with every run of line breaks and tabs turned into a space.
 */
function oneLine(text: string): string {
  const raw = typeof text === 'string' ? text : ''
  return raw.replace(/[\r\n\t\f\v]+/g, ' ').trim()
}

/**
 * Build the PowerShell script that raises one notification.
 *
 * The script carries both delivery paths and exits 0 when either one worked:
 * the WinRT toast first, the tray balloon when that API is unavailable. Keeping
 * both in one process means one spawn per notification and no fallback decision
 * in the Host.
 *
 * @param request - the notification to raise.
 * @returns one PowerShell script, ready for `-Command`.
 */
export function toastScript(request: NotificationRequest): string {
  const title = oneLine(request?.title ?? '')
  const body = oneLine(request?.body ?? '')
  const timeoutMs = Number.isFinite(request?.timeoutMs) ? Math.max(0, Math.floor(request.timeoutMs)) : 8000
  // Two copies of the text: the plain one goes to the balloon, the escaped one
  // becomes the toast's XML text nodes.
  const toastXml = `<toast><visual><binding template="ToastGeneric">`
    + `<text>${escapeXml(title)}</text><text>${escapeXml(body)}</text>`
    + `</binding></visual></toast>`
  return `# One DSH notification. Exit code 0 means it was delivered.
$ErrorActionPreference = 'Stop'
$title = '${powerShellQuote(title)}'
$body = '${powerShellQuote(body)}'
$delivered = $false
# Preferred path: a WinRT toast, which lands in the notification centre and
# honours Focus Assist settings.
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
  $document = [Windows.Data.Xml.Dom.XmlDocument]::new()
  $document.LoadXml('${powerShellQuote(toastXml)}')
  $toast = [Windows.UI.Notifications.ToastNotification]::new($document)
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${powerShellQuote(POWERSHELL_APP_ID)}').Show($toast)
  $delivered = $true
} catch {
  # The toast API is missing on Windows 8 and Server Core, and blocked on some
  # locked-down hosts; the tray balloon below still works there.
}
if (-not $delivered) {
  # Fallback: a tray balloon from the .NET Framework that Windows PowerShell
  # always has, so this path needs no extra install either.
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $balloon = New-Object System.Windows.Forms.NotifyIcon
  $balloon.Icon = [System.Drawing.SystemIcons]::Information
  $balloon.Visible = $true
  $balloon.ShowBalloonTip(${timeoutMs}, $title, $body, 'Info')
  # The Host waits for this process, and a balloon belongs to a live process,
  # so the script has to outlive the few seconds Windows needs to paint it.
  Start-Sleep -Milliseconds 8000
  $balloon.Dispose()
}
`
}

/**
 * Build the command that plays one WAV cue.
 *
 * `SoundPlayer` decodes uncompressed WAV only; the caller picks the system
 * asterisk for anything else.
 *
 * @param file - absolute WAV path; spaces and apostrophes are handled.
 * @returns one PowerShell command, ready for `-Command`.
 */
export function soundPlayerCommand(file: string): string {
  return `(New-Object Media.SoundPlayer '${powerShellQuote(file)}').PlaySync()`
}

/**
 * Read what `reg query … /v NOC_GLOBAL_SETTING_TOASTS_ENABLED` printed.
 *
 * The value is a `REG_DWORD`; the function is named after the registry value,
 * but its boolean keeps the polarity that matters to the Host: `true` means
 * toasts are globally disabled, i.e. Focus Assist (do not disturb) is on.
 *
 * @param text - the query's standard output.
 * @returns true for `0x0`, false for `0x1`, undefined for anything unreadable.
 */
export function parseToastsEnabled(text: string): boolean | undefined {
  if (typeof text !== 'string') return undefined
  const named = /NOC_GLOBAL_SETTING_TOASTS_ENABLED\s+REG_DWORD\s+(0x[0-9a-f]+|\d+)/i.exec(text)
  if (named === null) return undefined
  const token = (named[1] ?? '').toLowerCase()
  const value = token.startsWith('0x') ? Number.parseInt(token.slice(2), 16) : Number.parseInt(token, 10)
  // `reg query` writes 0 or 1; anything else is a value this backend has no
  // policy for, and guessing would risk silencing a real notification.
  if (value === 0) return true
  if (value === 1) return false
  return undefined
}

/**
 * Turn one `run` result into a delivery result.
 *
 * @param result - how the child ended.
 * @returns success without a detail, or the failure with the first useful
 *   message the child produced.
 */
const delivered = (result: RunResult): DeliveryResult => {
  if (result.code === 0) return { ok: true, code: 0, signal: result.signal }
  return {
    ok: false,
    code: result.code,
    signal: result.signal,
    detail: result.error ?? result.stderr.trim(),
  }
}

/**
 * Await one action, replacing a thrown error with a failed result.
 *
 * The contract says no backend method throws or rejects. `run` honours that,
 * but these methods also call the pure builders above; one unexpected value
 * must degrade to a failed delivery rather than an unhandled rejection in the
 * Host process. Duplicated in `darwin.ts` on purpose: platform siblings must
 * not import each other.
 *
 * @param action - the action to await.
 * @param fallback - what to return if it throws.
 * @returns the action's result, or the fallback.
 */
async function guarded<T>(action: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await action()
  } catch {
    return fallback
  }
}

/**
 * Create the Windows backend.
 *
 * @param overrides - executable names, every field defaulted.
 * @returns one backend; it spawns nothing until it is asked to do something.
 */
export function createWindowsBackend(overrides: WindowsOverrides = {}): DesktopBackend {
  const { powershell = 'powershell', reg = 'reg' } = overrides

  /** Children this backend still owns, killed on dispose. */
  const children = new Set<ChildProcess>()

  return {
    id: 'win32',
    // `SoundPlayer` only reads uncompressed WAV, so the Host resolves a `.wav`
    // sibling for the shipped Ogg Vorbis cues.
    cueFormat: 'wav' satisfies CueFormat,

    async notify(request: NotificationRequest, _options: BackendOptions): Promise<DeliveryResult> {
      return guarded(async () => {
        const result = await run(
          powershell,
          [...POWERSHELL_FLAGS, '-ExecutionPolicy', 'Bypass', '-Command', toastScript(request)],
          { stderr: 2000 },
          children,
        )
        return delivered(result)
      }, { ok: false, detail: 'powershell did not run' })
    },

    async dndEnabled(_options: BackendOptions): Promise<DndProbeResult> {
      return guarded(async () => {
        const result = await run(reg, ['query', TOASTS_KEY, '/v', TOASTS_VALUE], { stdout: 2000 }, children)
        if (result.error !== undefined) return { on: false, probe: 'reg', failure: { error: result.error } }
        if (result.code !== 0) return { on: false, probe: 'reg', failure: { code: result.code } }
        const suppressed = parseToastsEnabled(result.stdout)
        if (suppressed === undefined) {
          return { on: false, probe: 'reg', failure: { error: `${TOASTS_VALUE} is not in the query output` } }
        }
        return { on: suppressed, probe: 'reg' }
      }, { on: false, probe: 'reg', failure: { error: 'reg did not run' } })
    },

    async playCue(file: string, _volume: number, _options: BackendOptions): Promise<DeliveryResult> {
      return guarded(async () => {
        const path = typeof file === 'string' ? file : ''
        // `volume` is dropped: Windows exposes no per-file volume for cues, and
        // both players below run at the mixer level, so scaling would have to
        // rewrite the audio and is not worth it.
        const script = path.toLowerCase().endsWith('.wav') ? soundPlayerCommand(path) : SYSTEM_SOUND_COMMAND
        const result = await run(powershell, [...POWERSHELL_FLAGS, '-Command', script], { stderr: 2000 }, children)
        return delivered(result)
      }, { ok: false, detail: 'cue player did not run' })
    },

    dispose(): void {
      killAll(children)
    },
  }
}
