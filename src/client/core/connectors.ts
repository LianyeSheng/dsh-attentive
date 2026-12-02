/**
 * Feishu connector helpers used by the panel connector row.
 *
 * The account stream itself lives in panel.ts; this module only turns the
 * account view into the name and hint the row shows.
 */

import type { Locale } from '../../i18n.types.js'
import type { ConnectorAccountEntry } from './types.js'
import type { UiCopy } from '../ui/copy.js'
import { asRecord } from './helpers.js'

// ---------------------------------------------------------------------------
// Connectors
// ---------------------------------------------------------------------------

/** What the panel knows about the Feishu connector before the schema check. */
export type FeishuState =
  | 'loading'
  | 'no-connectors'
  | 'not-installed'
  | 'checking'
  | 'connected'
  | 'disconnected'

/** The state the row renders, including a plugin version that cannot store the fields. */
export type FeishuUiState = FeishuState | 'unsupported'

/** The connector snapshot the panel publishes. */
export interface FeishuSnapshot {
  readonly state: FeishuState
  /** The account entry the last frame listed, kept for its localized name. */
  readonly account: ConnectorAccountEntry | null
}

/** Patterns that name the signed-in user in an account's own copy. */
export const SIGNED_IN_AS: readonly RegExp[] = [
  /(?:已登录为|已登入为|登录为)\s*([^。.\n]+)/,
  /signed in as\s+([^。.\n]+)/i,
]

/**
 * Pick one localized string in the panel's language.
 *
 * The connector registry sends `LocalizedText`, which is either one string or a
 * table keyed by language with `en` always present.
 *
 * @param value - the localized value.
 * @param locale - the panel's language.
 * @returns the string to show, or `undefined` when the value carries none.
 */
export function localizedText(value: unknown, locale: Locale): string | undefined {
  if (typeof value === 'string') return value
  const record = asRecord(value)
  if (record === undefined) return undefined
  const exact = record[locale]
  if (typeof exact === 'string') return exact
  return typeof record.en === 'string' ? record.en : undefined
}

/**
 * Recover the signed-in user's name from an account entry.
 *
 * The Feishu account reports it inside its own detail line ("已登录为 X" /
 * "Signed in as X"); a connector that puts it in the status line works too.
 * Nothing is guessed: an entry without the phrase returns `null`, and the row
 * falls back to a generic "signed-in account".
 *
 * @param entry - the account entry, or `null` before one is listed.
 * @param locale - the panel's language.
 * @returns the name, or `null` when the copy does not carry one.
 */
export function feishuNameOf(entry: ConnectorAccountEntry | null, locale: Locale): string | null {
  if (entry === null) return null
  const display = entry.display
  const copy = entry.copy
  const candidates: readonly unknown[] = [
    display?.status,
    display?.detail,
    copy?.title,
    copy?.hint,
  ]
  for (const candidate of candidates) {
    const line = localizedText(candidate, locale)
    if (line === undefined) continue
    for (const pattern of SIGNED_IN_AS) {
      const match = pattern.exec(line)
      const name = match?.[1]?.trim()
      if (name !== undefined && name !== '') return name
    }
  }
  return null
}

/**
 * The line under the Feishu row that explains why its switch cannot move.
 *
 * @param state - the resolved row state.
 * @param text - the panel's copy.
 * @returns the hint, or `null` while the answer is still pending or usable.
 */
export function feishuHint(state: FeishuUiState, text: UiCopy): string | null {
  switch (state) {
    case 'no-connectors': return text.feishuNoConnectors
    case 'not-installed': return text.feishuNotInstalled
    case 'checking': return text.feishuChecking
    case 'disconnected': return text.feishuDisconnected
    case 'unsupported': return text.feishuUnsupported
    default: return null
  }
}
