/**
 * macOS cue installation: copy the shipped cues into the sound library.
 *
 * A notification's sound is a name macOS resolves from `~/Library/Sounds`,
 * `/Library/Sounds` and the system sound set; it cannot take an arbitrary file
 * path. Installing the cues there keeps the custom timbre while leaving Focus
 * and the alert volume to the system, which is why the backend carries the cue
 * inside the notification instead of spawning a player.
 */

import { copyFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { CueFiles, CueSounds } from '../types.ts'

/** System sounds used when a custom file cannot be installed for playback. */
export const SYSTEM_SOUND_FALLBACKS: CueSounds = {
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
 * A cue that is empty means "silent"; a file the system cannot decode, or a
 * failed copy, becomes the matching system sound instead.
 *
 * @param cues - the three resolved cue files.
 * @param soundsDir - destination sound library; defaults to `~/Library/Sounds`.
 * @returns one playable sound name per outcome, or `''` for silence.
 */
export function installNotificationSounds(
  cues: CueFiles,
  soundsDir: string = join(homedir(), 'Library', 'Sounds'),
): CueSounds {
  const names: CueSounds = { completed: '', attention: '', error: '' }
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
