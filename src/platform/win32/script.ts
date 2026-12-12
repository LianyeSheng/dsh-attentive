/**
 * The PowerShell builders: how one notification or cue becomes one script.
 *
 * Pure functions, so the exact scripts can be asserted on any machine; the
 * backend in `index.ts` only decides which executable runs them.
 */

import type { NotificationRequest } from '../types.ts'

/**
 * The AppUserModelID Windows already registers for Windows PowerShell.
 *
 * A `-Command` script has no packaged identity of its own, so this Start Menu
 * shortcut ID is the only one Windows will show a toast for.
 */
export const POWERSHELL_APP_ID =
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'

/** Played instead of a file when the cue is not a WAV `SoundPlayer` can read. */
export const SYSTEM_SOUND_COMMAND = '[System.Media.SystemSounds]::Asterisk.Play()'

/**
 * Escape one value for a PowerShell single-quoted string.
 *
 * Inside `'…'` PowerShell reads every character literally; the only escape is a
 * doubled apostrophe. The caller keeps the surrounding quotes itself, because
 * one of them embeds the value in a larger command line.
 *
 * @param text - raw text such as a file path or a notification title.
 * @returns the text with every `'` doubled.
 */
export function powerShellQuote(text: string): string {
  const raw = typeof text === 'string' ? text : ''
  return raw.replace(/'/g, "''")
}

/** XML entities the toast document needs; the five XML specials. */
const XML_ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

/**
 * Escape one text node of the toast XML.
 *
 * The XML document is handed to `XmlDocument.LoadXml`, so markup characters in
 * a model-written title or body must not reach it as markup.
 *
 * @param text - raw text from a notification request.
 * @returns the text with `& < > " '` turned into entities.
 */
export function escapeXml(text: string): string {
  const raw = typeof text === 'string' ? text : ''
  return raw.replace(/[&<>"']/g, (character) => XML_ENTITIES[character] ?? character)
}

/**
 * Flatten text to the single line both notification surfaces display.
 *
 * @param text - raw text.
 * @returns the text with every run of line breaks and tabs turned into a space.
 */
function oneLine(text: string): string {
  const raw = typeof text === 'string' ? text : ''
  return raw.replace(/[\r\n\t\f\v]+/g, ' ').trim()
}

/**
 * Build the PowerShell script that raises one notification.
 *
 * The script carries both delivery paths and exits 0 when either one worked:
 * the WinRT toast first, the tray balloon when that API is unavailable. Keeping
 * both in one process means one spawn per notification and no fallback decision
 * in the Host.
 *
 * @param request - the notification to raise.
 * @returns one PowerShell script, ready for `-Command`.
 */
export function toastScript(request: NotificationRequest): string {
  const title = oneLine(request?.title ?? '')
  const body = oneLine(request?.body ?? '')
  const timeoutMs = Number.isFinite(request?.timeoutMs) ? Math.max(0, Math.floor(request.timeoutMs)) : 8000
  // Two copies of the text: the plain one goes to the balloon, the escaped one
  // becomes the toast's XML text nodes.
  const toastXml = `<toast><visual><binding template="ToastGeneric">`
    + `<text>${escapeXml(title)}</text><text>${escapeXml(body)}</text>`
    + `</binding></visual></toast>`
  return `# One DSH notification. Exit code 0 means it was delivered.
$ErrorActionPreference = 'Stop'
$title = '${powerShellQuote(title)}'
$body = '${powerShellQuote(body)}'
$delivered = $false
# Preferred path: a WinRT toast, which lands in the notification centre and
# honours Focus Assist settings.
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
  $document = [Windows.Data.Xml.Dom.XmlDocument]::new()
  $document.LoadXml('${powerShellQuote(toastXml)}')
  $toast = [Windows.UI.Notifications.ToastNotification]::new($document)
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${powerShellQuote(POWERSHELL_APP_ID)}').Show($toast)
  $delivered = $true
} catch {
  # The toast API is missing on Windows 8 and Server Core, and blocked on some
  # locked-down hosts; the tray balloon below still works there.
}
if (-not $delivered) {
  # Fallback: a tray balloon from the .NET Framework that Windows PowerShell
  # always has, so this path needs no extra install either.
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $balloon = New-Object System.Windows.Forms.NotifyIcon
  $balloon.Icon = [System.Drawing.SystemIcons]::Information
  $balloon.Visible = $true
  $balloon.ShowBalloonTip(${timeoutMs}, $title, $body, 'Info')
  # The Host waits for this process, and a balloon belongs to a live process,
  # so the script has to outlive the few seconds Windows needs to paint it.
  Start-Sleep -Milliseconds 8000
  $balloon.Dispose()
}
`
}

/**
 * Build the command that plays one WAV cue.
 *
 * `SoundPlayer` decodes uncompressed WAV only; the caller picks the system
 * asterisk for anything else.
 *
 * @param file - absolute WAV path; spaces and apostrophes are handled.
 * @returns one PowerShell command, ready for `-Command`.
 */
export function soundPlayerCommand(file: string): string {
  return `(New-Object Media.SoundPlayer '${powerShellQuote(file)}').PlaySync()`
}
