/**
 * macOS backend: `osascript` for the popup, `defaults` for do-not-disturb, and
 * `afplay` for the cue.
 *
 * Same shape as the Linux backend: the executable names are injectable, every
 * script and argv is built by an exported pure function so it can be asserted
 * without a Mac, and each action is one `run` call. `osascript`, `defaults` and
 * `afplay` ship with macOS, so this backend installs nothing.
 */

import type { ChildProcess } from 'node:child_process'

import { killAll, run, type RunResult } from './run.ts'
import type {
  BackendOptions, CueFormat, DeliveryResult, DesktopBackend, DndProbeResult, NotificationRequest,
} from './types.ts'

/** Formats `afplay` decodes; a cue in any other format falls back to the beep. */
export const AFPLAY_EXTENSIONS = ['.wav', '.aiff', '.aif', '.mp3', '.m4a'] as const

/** Executable names this backend runs; tests point them at fakes. */
export interface DarwinCommands {
  /** Posts the AppleScript notification. */
  osascript: string
  /** Plays one cue file. */
  afplay: string
  /** Reads the Notification Centre preference. */
  defaults: string
}

/** Everything `createDarwinBackend` accepts. */
export interface DarwinOverrides extends Partial<DarwinCommands> {
  /**
   * Environment reserved for a future `terminal-notifier` lookup on `PATH`;
   * defaults to `process.env`. Nothing reads it yet.
   */
  env?: Readonly<Record<string, string | undefined>>
}

/** Arguments of the do-not-disturb probe, without the executable. */
const DND_ARGS = ['-currentHost', 'read', 'com.apple.notificationcenterui', 'doNotDisturb']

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
 * Read what `defaults read … doNotDisturb` printed.
 *
 * The value is a bare boolean-ish token (`1`, `0`, `true`, …) with a possible
 * trailing newline. Anything unrecognised is reported as "not on": muting a
 * cue is the destructive mistake, so a broken probe must never silence
 * notifications.
 *
 * @param text - the probe's standard output.
 * @returns true only for an explicit "on".
 */
export function parseDndDefaults(text: unknown): boolean {
  if (typeof text !== 'string') return false
  const value = text.trim().toLowerCase()
  return value === '1' || value === 'true' || value === 'yes' || value === 'on' || value === 'enabled'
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
  const { osascript = 'osascript', afplay = 'afplay', defaults = 'defaults' } = overrides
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

    async notify(request: NotificationRequest, _options: BackendOptions): Promise<DeliveryResult> {
      return guarded(async () => {
        const result = await run(osascript, ['-e', appleScriptFor(request)], { stderr: 2000 }, children)
        return delivered(result)
      }, { ok: false, detail: 'osascript did not run' })
    },

    async dndEnabled(_options: BackendOptions): Promise<DndProbeResult> {
      return guarded(async () => {
        const result = await run(defaults, DND_ARGS, { stdout: 200 }, children)
        if (result.error !== undefined) return { on: false, probe: 'defaults', failure: { error: result.error } }
        if (result.code !== 0) return { on: false, probe: 'defaults', failure: { code: result.code } }
        // The reading is only trusted when it says "on"; see `parseDndDefaults`.
        return { on: parseDndDefaults(result.stdout), probe: 'defaults' }
      }, { on: false, probe: 'defaults', failure: { error: 'defaults did not run' } })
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
