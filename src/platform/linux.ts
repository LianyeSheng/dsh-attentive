/**
 * Linux backend: one `notify-send` call, and the cue rides inside it.
 *
 * The notification service owns the popup and the sound: the resolved cue goes
 * in as the freedesktop `sound-file` hint, and the daemon decides whether it
 * plays it, at what volume, and whether Focus silences it. The plugin therefore
 * spawns no audio player and has no volume of its own.
 *
 * Every argv is built by an exported pure function, so it can be asserted
 * without a Linux desktop.
 */

import type { ChildProcess } from 'node:child_process'

import { killAll, run } from './run.ts'
import type {
  BackendOptions, DeliveryResult, DesktopBackend, NotificationRequest,
} from './types.ts'

/** Options `notify-send` needs; a subset of the plugin's resolved options. */
export interface NotificationStyle {
  appName: string
  urgency: string
  timeoutMs: number
}

/**
 * Build the `notify-send` argv for one notification.
 *
 * @param style - application name, urgency and timeout.
 * @param notification - `{ title, body }` already flattened to one line.
 * @param icon - resolved icon path or theme name; empty for no icon.
 * @param soundFile - absolute cue file handed to the daemon; empty for silence.
 * @returns argument list, without the executable.
 */
export function notificationArgs(
  style: NotificationStyle,
  notification: { title: string; body: string },
  icon = '',
  soundFile = '',
): string[] {
  const args = ['-a', style.appName, '-u', style.urgency, '-t', String(Math.floor(style.timeoutMs))]
  if (icon !== '') args.push('-i', icon)
  // The freedesktop spec's sound-file hint: the notification service resolves
  // and plays the file itself, so the system volume and Focus rules apply.
  if (soundFile !== '') args.push('--hint', `string:sound-file:${soundFile}`)
  // `--` terminates option parsing, so a body that starts with `-` stays a body.
  args.push('--', notification.title, notification.body)
  return args
}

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

    async notify(request: NotificationRequest, options: BackendOptions): Promise<DeliveryResult> {
      const command = (options.command ?? '').trim() === '' ? 'notify-send' : (options.command ?? '').trim()
      const soundFile = request.withSound === false ? '' : (request.cueFile ?? '')
      return delivered(await run(command, notificationArgs(request, request, request.icon, soundFile), { stderr: 2000 }, children))
    },

    dispose(): void {
      killAll(children)
    },
  }
}
