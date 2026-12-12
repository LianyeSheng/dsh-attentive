/**
 * Windows backend: one PowerShell script per action and
 * `System.Media.SoundPlayer` for the cue.
 *
 * Windows has no `notify-send` equivalent, so a notification is one PowerShell
 * process that first tries the WinRT toast API (notification centre, Focus
 * Assist aware) and then falls back to the legacy tray balloon that still
 * exists on Windows 8 and Server Core. Exit code 0 means "delivered", because
 * the toast API reports a queued notification through an exception rather than
 * a return value. The scripts themselves are pure builders in `script.ts`.
 */

import type { ChildProcess } from 'node:child_process'

import { killAll, run, type RunResult } from '../run.ts'
import type {
  BackendOptions, CueFormat, DeliveryResult, DesktopBackend, NotificationRequest,
} from '../types.ts'
import { SYSTEM_SOUND_COMMAND, soundPlayerCommand, toastScript } from './script.ts'

/** Executable names this backend runs; tests point them at fakes. */
export interface WindowsCommands {
  /** Runs every toast, balloon and sound command. */
  powershell: string
}

/** Everything `createWindowsBackend` accepts. */
export type WindowsOverrides = Partial<WindowsCommands>

/** Flags every PowerShell invocation carries: no profile, no prompts. */
const POWERSHELL_FLAGS = ['-NoProfile', '-NonInteractive']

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
 * Host process.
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
  const { powershell = 'powershell' } = overrides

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

    async playCue(file: string, _options: BackendOptions): Promise<DeliveryResult> {
      return guarded(async () => {
        const path = typeof file === 'string' ? file : ''
        // Playback runs at the mixer level: both branches below follow the
        // system output volume instead of scaling it a second time.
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
