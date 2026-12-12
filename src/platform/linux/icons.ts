/**
 * Linux icon resolution: turn one configured icon setting into something a
 * freedesktop notification daemon can use.
 *
 * A value containing a path separator is a file path: absolute as-is, `~/...`
 * expanded, anything else relative to the plugin package. A bare value is an
 * icon-theme name — `dsh-harness` is the name this dotfiles repo installs for
 * the DeepSeek Harness app icon. For a theme name the largest installed PNG
 * under `<data>/icons/hicolor` is preferred, because a notification daemon
 * renders an absolute file more reliably than it resolves a theme name; when no
 * such file exists the name is passed through unchanged.
 *
 * Only the Linux backend shows a custom icon, so this whole probe is a Linux
 * specialization; the other platforms ignore the icon and never call it.
 */

import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { IconResolver, IconSettings } from '../types.ts'

/** One resolved icon per outcome; an empty string means "no icon". */
export interface IconSet {
  completed: string
  error: string
  attention: string
}

/**
 * Turn an icon setting into something a notification daemon can use.
 *
 * @param icon - the configured icon value.
 * @param packageDir - directory a relative path resolves against.
 * @param dataHome - icon data directory; defaults to `$XDG_DATA_HOME` or `~/.local/share`.
 * @returns an absolute path, a theme name, or an empty string for no icon.
 */
export function resolveIcon(
  icon: unknown,
  packageDir: string = process.cwd(),
  dataHome: string = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'),
): string {
  if (typeof icon !== 'string' || icon.trim() === '') return ''
  const value = icon.trim()
  if (value.includes('/')) {
    const path = value.startsWith('~/')
      ? join(homedir(), value.slice(2))
      : value.startsWith('/') ? value : join(packageDir, value)
    return existsSync(path) ? path : ''
  }
  const root = join(dataHome, 'icons', 'hicolor')
  let sizes: string[] = []
  try {
    sizes = readdirSync(root).filter((entry) => /^\d+x\d+$/.test(entry))
  } catch {
    return value
  }
  sizes.sort((left, right) => Number.parseInt(left, 10) - Number.parseInt(right, 10))
  for (const size of sizes.reverse()) {
    const path = join(root, size, 'apps', `${value}.png`)
    if (existsSync(path)) return path
  }
  return value
}

/**
 * Pick the icon for one notification's cue.
 *
 * An unknown or missing cue is a completion: it is the outcome a caller gets
 * when it supplies none, and it always has an icon.
 *
 * @param icons - the resolved set.
 * @param cue - the cue key the notification carries.
 * @returns the icon path or theme name.
 */
export function iconFor(icons: IconSet, cue: string | null): string {
  if (cue === 'error') return icons.error
  if (cue === 'attention') return icons.attention
  return icons.completed
}

/**
 * Resolve the three outcome icons once per activation.
 *
 * The completion icon is the fallback: an error or attention icon that cannot be
 * resolved (or is not configured) keeps the popup visible instead of leaving it
 * iconless.
 *
 * @param settings - the three configured icon values.
 * @param packageDir - the plugin package directory.
 * @returns the resolver the delivery asks per cue.
 */
export function resolveIcons(settings: IconSettings, packageDir: string): IconResolver {
  const fallbackIcon = resolveIcon(settings.icon, packageDir)
  const icons: IconSet = {
    completed: fallbackIcon,
    error: resolveIcon(settings.iconError, packageDir) || fallbackIcon,
    attention: resolveIcon(settings.iconAttention, packageDir) || fallbackIcon,
  }
  return { for: (cue) => iconFor(icons, cue) }
}
