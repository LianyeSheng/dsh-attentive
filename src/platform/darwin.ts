/**
 * macOS backend: `osascript` posts the popup and names the cue.
 *
 * A notification's sound is a name macOS resolves from `~/Library/Sounds`,
 * `/Library/Sounds` and the system sound set, so the same AppleScript statement
 * that raises the popup also names the cue. The backend spawns no audio player
 * and ships no helper: activation installs the shipped cues under
 * `~/Library/Sounds` and falls back to a system sound name when it cannot.
 */

import type { ChildProcess } from 'node:child_process'

import { killAll, run, type RunResult } from './run.ts'
import type {
  BackendOptions, CueFormat, DeliveryResult, DesktopBackend, NotificationRequest,
} from './types.ts'

/** Executable names this backend runs; tests point them at fakes. */
export interface DarwinCommands {
  /** Posts the AppleScript notification. */
  osascript: string
}

/** Everything `createDarwinBackend` accepts. */
export type DarwinOverrides = Partial<DarwinCommands>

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
 * only free-text field besides title and body. A cue is named, not pathed:
 * macOS resolves `sound name` from `~/Library/Sounds`, `/Library/Sounds` and the
 * system sound set, so a custom cue is installed under that name and a system
 * name (Glass / Ping / Basso) backs it up. `request.icon` is ignored entirely —
 * an AppleScript notification cannot carry a custom image.
 *
 * @param request - the notification to raise.
 * @returns one AppleScript statement, ready for `osascript -e`.
 */
export function appleScriptFor(request: NotificationRequest): string {
  const title = escapeAppleScript(request?.title ?? '')
  const body = escapeAppleScript(request?.body ?? '')
  const appName = escapeAppleScript(request?.appName ?? '')
  const sound = escapeAppleScript(request?.soundName ?? '')
  const subtitle = appName === '' ? '' : ` subtitle "${appName}"`
  const soundClause = sound === '' ? '' : ` sound name "${sound}"`
  return `display notification "${body}" with title "${title}"${subtitle}${soundClause}`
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
 * but `notify` also calls the pure builder above; one unexpected value must
 * degrade to a failed delivery rather than an unhandled rejection in the Host
 * process.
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
 * @param overrides - executable names; every field has a macOS default.
 * @returns one backend; it spawns nothing until it is asked to do something.
 */
export function createDarwinBackend(overrides: DarwinOverrides = {}): DesktopBackend {
  const { osascript = 'osascript' } = overrides

  /** Children this backend still owns, killed on dispose. */
  const children = new Set<ChildProcess>()

  return {
    id: 'darwin',
    // macOS resolves a notification's `sound name`; the shipped cues are
    // installed as the `.wav` siblings NSSound decodes.
    cueFormat: 'wav' satisfies CueFormat,
    // The AppleScript names the cue, so the notification carries its sound and
    // macOS itself applies Focus to it.
    soundInNotification: true,

    async notify(request: NotificationRequest, _options: BackendOptions): Promise<DeliveryResult> {
      return guarded(async () => {
        const result = await run(osascript, ['-e', appleScriptFor(request)], { stderr: 2000 }, children)
        return delivered(result)
      }, { ok: false, detail: 'osascript did not run' })
    },

    dispose(): void {
      killAll(children)
    },
  }
}
