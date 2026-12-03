/**
 * macOS backend: `osascript` for the popup and `afplay` for the cue.
 *
 * Same shape as the Linux backend: the executable names are injectable, every
 * script and argv is built by an exported pure function so it can be asserted
 * without a Mac, and each action is one `run` call. `osascript` and `afplay`
 * ship with macOS, so this backend installs nothing.
 */

import type { ChildProcess } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { join } from 'node:path'

import { killAll, run, type RunResult } from './run.ts'
import type {
  BackendOptions, CueFormat, DeliveryResult, DesktopBackend, NotificationRequest,
} from './types.ts'

/** Formats `afplay` decodes; a cue in any other format falls back to the beep. */
export const AFPLAY_EXTENSIONS = ['.wav', '.aiff', '.aif', '.mp3', '.m4a'] as const

/** Bundle id the helper impersonates; the same attribution the osascript path has. */
export const NOTIFICATION_SENDER = 'com.apple.ScriptEditor2'

/** Helper binary location inside the package. */
const HELPER_RELATIVE_PATH = join('src', 'macos', 'bin', 'dsh-attentive-notify')

/**
 * True when a bundled helper can actually be executed.
 *
 * @param path - candidate binary path.
 * @returns true when the file exists and is executable by this user.
 */
function isExecutable(path: string): boolean {
  if (path === '') return false
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Executable names this backend runs; tests point them at fakes. */
export interface DarwinCommands {
  /** Posts the AppleScript notification. */
  osascript: string
  /** Plays one cue file. */
  afplay: string
}

/** Everything `createDarwinBackend` accepts. */
export interface DarwinOverrides extends Partial<DarwinCommands> {
  /** Absolute path of the bundled notification helper; defaults to the package build. */
  helperPath?: string
  /** Package root, used to locate the bundled helper. */
  packageDir?: string

  /**
   * Environment reserved for a future `terminal-notifier` lookup on `PATH`;
   * defaults to `process.env`. Nothing reads it yet.
   */
  env?: Readonly<Record<string, string | undefined>>
}

/**
 * Build the argv for the bundled macOS notification helper.
 *
 * The helper carries the cue itself, so the notification reaches Notification
 * Center with a custom icon and a named sound and the system applies Focus.
 * App name is shown as the subtitle, exactly like the
 * osascript path.
 *
 * @param request - the notification, with `soundName` resolved by the caller.
 * @returns argument list, without the executable.
 */
export function darwinHelperArgs(request: NotificationRequest): string[] {
  const args = ['--title', request.title, '--message', request.body, '--sender', NOTIFICATION_SENDER]
  if (request.appName !== '') args.push('--subtitle', request.appName)
  if (typeof request.soundName === 'string' && request.soundName !== '') {
    args.push('--sound', request.soundName)
  }
  if (typeof request.icon === 'string' && request.icon.startsWith('/')) args.push('--icon', request.icon)
  return args
}

/** AppleScript run instead of `afplay` when the cue is not a decodable format. */
const BEEP_SCRIPT = 'beep'

/**
 * Flatten one string into the body of an AppleScript double-quoted literal.
 *
 * AppleScript understands exactly two escapes inside `"…"` — `\"` and `\\` —
 * and treats everything else literally, so a raw line break would end the `-e`
 * argument mid-statement. A notification shows a single line anyway, so every
 * run of control characters collapses to one space before the escapes are
 * applied.
 *
 * @param text - raw text from a notification request.
 * @returns the text, safe to place between two double quotes.
 */
export function escapeAppleScript(text: string): string {
  const raw = typeof text === 'string' ? text : ''
  return raw
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
}

/**
 * Build the AppleScript that raises one notification.
 *
 * `display notification` has no application-name parameter: the Notification
 * Centre always attributes the popup to the calling bundle (here the
 * `osascript` host), so `request.appName` goes into the `subtitle` slot, the
 * only free-text field besides title and body. `request.icon` is ignored
 * entirely — macOS does not let an AppleScript notification carry a custom
 * image; only a signed helper bundle (such as `terminal-notifier`) can.
 *
 * @param request - the notification to raise.
 * @returns one AppleScript statement, ready for `osascript -e`.
 */
export function appleScriptFor(request: NotificationRequest): string {
  const title = escapeAppleScript(request?.title ?? '')
  const body = escapeAppleScript(request?.body ?? '')
  const appName = escapeAppleScript(request?.appName ?? '')
  const subtitle = appName === '' ? '' : ` subtitle "${appName}"`
  return `display notification "${body}" with title "${title}"${subtitle}`
}

/**
 * Build the `afplay` argv for one cue.
 *
 * @param file - absolute sound file path.
 * @param volume - normalized level; clamped to 0..1 and defaulted to full.
 * @returns argument list, without the executable.
 */
export function afplayArgs(file: string, volume = 1): string[] {
  const level = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
  // `afplay -v` takes any positive double; two decimals are plenty for 0–1.
  return ['-v', level.toFixed(2), file]
}

/**
 * True when `afplay` can decode this file.
 *
 * @param file - absolute cue path.
 * @returns true for the extensions `afplay` handles.
 */
function canAfplay(file: string): boolean {
  const lower = file.toLowerCase()
  return AFPLAY_EXTENSIONS.some((extension) => lower.endsWith(extension))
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
 * Host process. Duplicated in `win32.ts` on purpose: platform siblings must not
 * import each other.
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
 * Create the macOS backend.
 *
 * @param overrides - executable names, and an environment reserved for a future
 *   `terminal-notifier` lookup; every field has a macOS default.
 * @returns one backend; it spawns nothing until it is asked to do something.
 */
export function createDarwinBackend(overrides: DarwinOverrides = {}): DesktopBackend {
  const { osascript = 'osascript', afplay = 'afplay' } = overrides
  // The bundled helper is preferred when present; a checkout without a build of
  // it (or an unsupported macOS) still gets the osascript + afplay paths.
  const helper = overrides.helperPath ?? (
    overrides.packageDir === undefined ? '' : join(overrides.packageDir, HELPER_RELATIVE_PATH)
  )
  const helperReady = isExecutable(helper)
  // Accepted for parity with the Linux backend, where the player is located on
  // `PATH`; macOS ships every executable below, so no lookup needs it yet.
  void (overrides.env ?? process.env)

  /** Children this backend still owns, killed on dispose. */
  const children = new Set<ChildProcess>()

  return {
    id: 'darwin',
    // `afplay` decodes WAV and the usual lossy formats but not the shipped Ogg
    // Vorbis cues; for those the Host resolves a `.wav` sibling.
    cueFormat: 'wav' satisfies CueFormat,
    // With the helper, the notification carries its own sound and macOS applies
    // Focus; no separate afplay is needed.
    soundInNotification: helperReady,

    async notify(request: NotificationRequest, _options: BackendOptions): Promise<DeliveryResult> {
      if (helperReady) {
        return guarded(async () => {
          const result = await run(helper, darwinHelperArgs(request), { stderr: 2000 }, children)
          return delivered(result)
        }, { ok: false, detail: 'notification helper did not run' })
      }
      return guarded(async () => {
        const result = await run(osascript, ['-e', appleScriptFor(request)], { stderr: 2000 }, children)
        return delivered(result)
      }, { ok: false, detail: 'osascript did not run' })
    },

    async playCue(file: string, volume: number, _options: BackendOptions): Promise<DeliveryResult> {
      return guarded(async () => {
        const path = typeof file === 'string' ? file : ''
        if (!canAfplay(path)) {
          // `afplay` refuses formats it cannot decode — the shipped cues are Ogg
          // Vorbis — so an unplayable cue becomes the system beep instead of a
          // silent failure nobody would notice.
          return delivered(await run(osascript, ['-e', BEEP_SCRIPT], { stderr: 2000 }, children))
        }
        return delivered(await run(afplay, afplayArgs(path, volume), { stderr: 2000 }, children))
      }, { ok: false, detail: 'cue player did not run' })
    },

    dispose(): void {
      killAll(children)
    },
  }
}
