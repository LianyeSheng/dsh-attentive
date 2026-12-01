/**
 * Linux backend: `notify-send`, a libnotify-compatible player probe, and the
 * quickshell (caelestia) do-not-disturb IPC.
 *
 * This is the reference implementation; macOS and Windows keep the same shape.
 * Everything Linux-specific lives here — the executable names, the player
 * table, and the `qs ipc` probe — so nothing above this file knows about them.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'

import { killAll, run } from './run.ts'
import type {
  BackendOptions, CueFormat, DeliveryResult, DesktopBackend, DndProbeResult, NotificationRequest,
} from './types.ts'

/** Known players, each with the flags that make it play one file at `volume` and exit quietly. */
export const PLAYERS = {
  paplay: (file: string, volume: number) => [`--volume=${Math.round(volume * 65536)}`, file],
  'pw-play': (file: string, volume: number) => [`--volume=${volume.toFixed(2)}`, file],
  // ffmpeg's players take `-option value`, never `-option=value`.
  ffplay: (file: string, volume: number) => [
    '-nodisp', '-autoexit', '-loglevel', 'quiet', '-volume', String(Math.round(volume * 100)), file,
  ],
  mpv: (file: string, volume: number) => [
    '--no-video', '--really-quiet', `--volume=${Math.round(volume * 100)}`, file,
  ],
  aplay: (file: string) => ['-q', file],
} satisfies Record<string, (file: string, volume: number) => string[]>

/** Every player name this backend knows, in preference order. */
export type PlayerName = keyof typeof PLAYERS

/**
 * Build the argv for one player.
 *
 * @param player - command name; an unknown name still receives the bare file.
 * @param file - absolute sound file path.
 * @param volume - normalized level; clamped to 0..1 and defaulted to full.
 * @returns argument list, without the executable.
 */
export function playerArgs(player: string, file: string, volume = 1): string[] {
  const level = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
  const build = PLAYERS[player as PlayerName]
  return build === undefined ? [file] : build(file, level)
}

/**
 * Pick the first known player that is on `PATH`.
 *
 * @param env - environment to read `PATH` from; defaults to `process.env`.
 * @returns the player name, or an empty string when none is installed.
 */
export function pickPlayer(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const directories = (env.PATH ?? '').split(':').filter(Boolean)
  for (const player of Object.keys(PLAYERS)) {
    for (const directory of directories) {
      if (existsSync(join(directory, player))) return player
    }
  }
  return ''
}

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
 * @param notification - `{ title, body }` already flattened.
 * @param icon - resolved icon path or theme name; empty for no icon.
 * @returns argument list, without the executable.
 */
export function notificationArgs(
  style: NotificationStyle,
  notification: { title: string; body: string },
  icon = '',
): string[] {
  const args = ['-a', style.appName, '-u', style.urgency, '-t', String(Math.floor(style.timeoutMs))]
  if (icon !== '') args.push('-i', icon)
  // `--` terminates option parsing, so a body that starts with `-` stays a body.
  args.push('--', notification.title, notification.body)
  return args
}

/**
 * Read a do-not-disturb probe's stdout.
 *
 * @param text - the probe's standard output.
 * @returns true for a positive answer; false for an explicit negative or an
 *   unreadable one.
 */
export function parseDndOutput(text: unknown): boolean {
  if (typeof text !== 'string') return false
  const value = text.trim().toLowerCase()
  return value === 'true' || value === '1' || value === 'yes' || value === 'on' || value === 'enabled'
}

/**
 * The built-in DND probe: caelestia's quickshell exposes `notifs isDndEnabled`.
 * `--any-display` is required because the Host process is not a Wayland client.
 */
export const DEFAULT_DND_COMMAND = 'qs ipc -c caelestia --any-display call notifs isDndEnabled'

/** Arguments of the built-in probe, without the executable. */
const DEFAULT_DND_ARGS = DEFAULT_DND_COMMAND.split(' ').slice(1)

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
 * @param env - environment used to look up an audio player; defaults to `process.env`.
 * @returns one backend; it spawns nothing until it is asked to do something.
 */
export function createLinuxBackend(
  env: Readonly<Record<string, string | undefined>> = process.env,
): DesktopBackend {
  /** Children this backend still owns, killed on dispose. */
  const children = new Set<ChildProcess>()
  /** Player detected once, so every cue does not rescan `PATH`. */
  let cachedPlayer: string | undefined

  return {
    id: 'linux',
    // Every player in PLAYERS handles the shipped Ogg Vorbis cues.
    cueFormat: 'any' satisfies CueFormat,

    async notify(request: NotificationRequest, options: BackendOptions): Promise<DeliveryResult> {
      const command = (options.command ?? '').trim() === '' ? 'notify-send' : (options.command ?? '').trim()
      return delivered(await run(command, notificationArgs(request, request, request.icon), { stderr: 2000 }, children))
    },

    async dndEnabled(options: BackendOptions): Promise<DndProbeResult> {
      const override = (options.dndCommand ?? '').trim()
      const probe = override === '' ? 'qs' : override
      const args = override === '' ? DEFAULT_DND_ARGS : []
      const result = await run(probe, args, { stdout: 200 }, children)
      if (result.error !== undefined) return { on: false, probe, failure: { error: result.error } }
      if (result.code !== 0) return { on: false, probe, failure: { code: result.code } }
      return { on: parseDndOutput(result.stdout), probe }
    },

    async playCue(file: string, volume: number, options: BackendOptions): Promise<DeliveryResult> {
      if (cachedPlayer === undefined) {
        const configured = (options.player ?? '').trim()
        cachedPlayer = configured === '' ? pickPlayer(env) : configured
      }
      if (cachedPlayer === '') return { ok: false, unsupported: true, detail: 'no audio player' }
      return delivered(await run(cachedPlayer, playerArgs(cachedPlayer, file, volume), {}, children))
    },

    dispose(): void {
      killAll(children)
    },
  }
}
