/**
 * macOS backend: `osascript` posts the popup and names the cue.
 *
 * A notification's sound is a name macOS resolves from `~/Library/Sounds`,
 * `/Library/Sounds` and the system sound set, so the same AppleScript statement
 * that raises the popup also names the cue. The backend spawns no audio player
 * and ships no helper: activation installs the shipped cues under
 * `~/Library/Sounds` (see `sounds.ts`) and falls back to a system sound name
 * when it cannot.
 */

import type { ChildProcess } from 'node:child_process'

import { killAll, run, type RunResult } from '../run.ts'
import type {
  BackendOptions, CueFormat, DeliveryResult, DesktopBackend, NotificationRequest,
} from '../types.ts'
import { appleScriptFor } from './script.ts'
import { installNotificationSounds } from './sounds.ts'

/** Executable names this backend runs; tests point them at fakes. */
export interface DarwinCommands {
  /** Posts the AppleScript notification. */
  osascript: string
}

/** Everything `createDarwinBackend` accepts. */
export type DarwinOverrides = Partial<DarwinCommands>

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

    installCues(cues) {
      return installNotificationSounds(cues)
    },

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
