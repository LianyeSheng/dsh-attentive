/**
 * Linux backend: one `notify-send` call, and the cue rides inside it.
 *
 * The notification service owns the popup and the sound: the resolved cue goes
 * in as the freedesktop `sound-file` hint, and the daemon decides whether it
 * plays it, at what volume, and whether Focus silences it. The plugin therefore
 * spawns no audio player and has no volume of its own. The argv builder and the
 * icon resolution are pure platform specializations in `args.ts` and
 * `icons.ts`.
 */

import type { ChildProcess } from 'node:child_process'

import { killAll, run } from '../run.ts'
import type {
  BackendOptions, DesktopBackend, DeliveryResult, NotificationRequest,
} from '../types.ts'
import { notificationArgs } from './args.ts'
import { resolveIcons } from './icons.ts'

/** The executable Linux uses unless the profile configures another one. */
export const DEFAULT_NOTIFY_SEND = 'notify-send'

/** Turn one `run` result into a delivery result. */
const delivered = (result: Awaited<ReturnType<typeof run>>): DeliveryResult => {
  if (result.error !== undefined) return { ok: false, detail: result.error }
  return {
    ok: result.code === 0,
    code: result.code,
    signal: result.signal,
    detail: result.stderr.trim(),
  }
}

/**
 * Create the Linux backend.
 *
 * @returns one backend; it spawns nothing until it is asked to do something.
 */
export function createLinuxBackend(): DesktopBackend {
  /** Children this backend still owns, killed on dispose. */
  const children = new Set<ChildProcess>()

  return {
    id: 'linux',
    // The daemon decodes what the sound theme decodes; a `.wav` sibling is the
    // safest cue to hand it, so the Host resolves one when it exists.
    cueFormat: 'wav',
    // The cue travels inside the notification, so there is no player to start
    // and the platform applies its own volume and Focus rules to the sound.
    soundInNotification: true,

    // A freedesktop daemon is the only surface that renders a custom icon.
    prepareIcons: resolveIcons,

    async notify(request: NotificationRequest, options: BackendOptions): Promise<DeliveryResult> {
      const configured = (options.command ?? '').trim()
      const command = configured === '' ? DEFAULT_NOTIFY_SEND : configured
      const soundFile = request.withSound === false ? '' : (request.cueFile ?? '')
      return delivered(await run(command, notificationArgs(request, request, request.icon, soundFile), { stderr: 2000 }, children))
    },

    dispose(): void {
      killAll(children)
    },
  }
}
