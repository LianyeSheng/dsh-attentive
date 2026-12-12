/**
 * The `notify-send` argv builder.
 *
 * A pure function, so the exact argument list can be asserted on any machine;
 * the backend in `index.ts` only decides which executable runs it.
 */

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
