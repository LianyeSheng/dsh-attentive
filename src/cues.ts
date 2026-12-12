/**
 * Cue assets: which sound each outcome plays, and how a configured value
 * becomes a file the current platform can actually play.
 *
 * Every outcome has its own cue key, and the key does double duty: it selects
 * the icon as well as the sound, and it travels inside the composed
 * notification so a queued message takes the outcome's cue. A configured value
 * is a path relative to the plugin package (so `sounds/bounce.ogg` works from
 * any working directory), an absolute path, or `~/...`; a missing file disables
 * that cue instead of failing the delivery.
 */

import { existsSync } from 'node:fs'
import { copyFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { Options } from './config.ts'
import type { CueFormat } from './platform/types.ts'

/**
 * The cue key of one outcome.
 *
 * It is also the icon key, and the value the `notify` tool's `level` maps onto,
 * so the three keys are the plugin's whole vocabulary of "what happened".
 */
export type Cue = 'completed' | 'error' | 'attention'

/** One resolved cue file per outcome; an empty string means "play nothing". */
export interface CueFiles {
  completed: string
  error: string
  attention: string
}

/** Sound names a backend that carries the cue in the notification can play. */
export interface CueSoundNames {
  completed: string
  attention: string
  error: string
}

/** System sounds used when a custom file cannot be installed for notification playback. */
export const SYSTEM_SOUND_FALLBACKS: CueSoundNames = {
  completed: 'Glass',
  attention: 'Ping',
  error: 'Basso',
}

/** Formats NSSound (and therefore a notification sound name) can decode. */
const NOTIFICATION_SOUND_EXTENSIONS = ['.wav', '.aiff', '.aif', '.mp3', '.m4a']

/**
 * Install the three cue files into the user's sound library so a notification
 * can name them.
 *
 * macOS plays a notification's sound by name from `~/Library/Sounds`; it cannot
 * take an arbitrary file path. Installing the shipped cues there keeps the
 * custom timbre while leaving Focus to the system. A cue that
 * is empty means "silent"; a file the system cannot decode, or a failed copy,
 * becomes the matching system sound instead.
 *
 * @param cues - the three resolved cue files.
 * @param soundsDir - destination sound library; defaults to `~/Library/Sounds`.
 * @returns one playable sound name per outcome, or `''` for silence.
 */
export function installNotificationSounds(
  cues: CueFiles,
  soundsDir: string = join(homedir(), 'Library', 'Sounds'),
): CueSoundNames {
  const names: CueSoundNames = { completed: '', attention: '', error: '' }
  for (const key of ['completed', 'attention', 'error'] as const) {
    const file = cues[key]
    if (file === '') continue
    const lower = file.toLowerCase()
    const extension = NOTIFICATION_SOUND_EXTENSIONS.find((candidate) => lower.endsWith(candidate))
    if (extension === undefined) {
      names[key] = SYSTEM_SOUND_FALLBACKS[key]
      continue
    }
    const name = `dsh-attentive-${key}`
    try {
      mkdirSync(soundsDir, { recursive: true })
      copyFileSync(file, join(soundsDir, `${name}${extension}`))
      names[key] = name
    } catch {
      names[key] = SYSTEM_SOUND_FALLBACKS[key]
    }
  }
  return names
}

/**
 * Resolve a configured sound to a playable file.
 *
 * An absolute path (or `~/...`) is used as-is; anything else is relative to the
 * plugin package directory, so the shipped cues resolve the same way in every
 * installation. A missing file disables the sound instead of failing.
 *
 * @param sound - the configured value; empty means silent.
 * @param packageDir - the plugin package directory.
 * @returns an absolute path, or an empty string.
 */
export function resolveSound(sound: unknown, packageDir: string): string {
  if (typeof sound !== 'string' || sound.trim() === '') return ''
  const value = sound.trim()
  const path = value.startsWith('~/')
    ? join(homedir(), value.slice(2))
    : value.startsWith('/') ? value : join(packageDir, value)
  return existsSync(path) ? path : ''
}

/**
 * Pick the file a platform can decode.
 *
 * The shipped cues are Ogg Vorbis; a consumer that only decodes uncompressed
 * audio — including the freedesktop `sound-file` hint the Linux notification
 * service reads — asks for the `.wav` sibling this package also ships. A file
 * that has no sibling, or a consumer that reads Ogg, is left untouched.
 *
 * @param file - an already resolved absolute path.
 * @param format - the cue format the backend supports.
 * @returns the file to play, or an empty string when there is none.
 */
function playableFile(file: string, format: CueFormat): string {
  if (format !== 'wav' || file === '') return file
  const sibling = file.replace(/\.ogg$/, '.wav')
  return sibling !== file && existsSync(sibling) ? sibling : file
}

/**
 * Resolve the three outcome cues once per activation.
 *
 * The attention cue is the fallback for a failure whose own cue is missing, so a
 * failed turn still makes a sound on a slimmed-down installation.
 *
 * @param options - resolved options.
 * @param packageDir - the plugin package directory.
 * @param format - the cue format the platform backend supports.
 * @returns the cue file for each outcome.
 */
export function resolveCueFiles(options: Options, packageDir: string, format: CueFormat): CueFiles {
  const attention = playableFile(resolveSound(options.soundAttention, packageDir), format)
  const error = playableFile(resolveSound(options.soundError, packageDir), format)
  return {
    completed: playableFile(resolveSound(options.sound, packageDir), format),
    error: error !== '' ? error : attention,
    attention,
  }
}

/**
 * Pick the file for one notification's cue key.
 *
 * @param cues - the resolved files.
 * @param cue - the cue key the notification carries.
 * @returns the file to play, or an empty string when that key has none.
 */
export function cueFor(cues: CueFiles, cue: string | null): string {
  if (cue === 'error') return cues.error
  if (cue === 'attention') return cues.attention
  if (cue === 'completed') return cues.completed
  return ''
}
