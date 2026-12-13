/**
 * The AppleScript builders: how one notification request becomes one
 * `osascript -e` statement.
 *
 * Pure functions, so they can be asserted on any machine; the backend in
 * `index.ts` only decides which executable runs them.
 */

import type { NotificationRequest } from '../types.ts'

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
 * system sound set, so `installNotificationSounds` installs a custom cue under
 * that name and a system name backs it up. `request.icon` is ignored entirely —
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
