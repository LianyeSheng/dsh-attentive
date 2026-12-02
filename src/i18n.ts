/**
 * Bilingual text mechanics: resolve a bilingual table to one language, and
 * decide which language this activation speaks.
 *
 * Concrete copy does not live here. A module that owns text defines its shape
 * and its `LocalizedText` table (for example `notify.ts` and `client.ts`); this
 * module only knows how to pick a language and how to walk a table.
 *
 * The active language is decided once per call by {@link resolveLocale}: the
 * plugin's own `language` setting wins, then DSH's stored `locale.preference`,
 * then the process environment, and English last.
 */

import type { Locale, Localized, LocalizedText } from './i18n.types.js'

export type { Locale, Localized, LocalizedText } from './i18n.types.js'

/**
 * Resolve a bilingual table to one language.
 *
 * String rows stay strings; formatter rows stay functions, so a caller can use
 * the result exactly as it would use a plain text definition.
 *
 * @param text - the bilingual table.
 * @param locale - the language to resolve.
 * @returns one copy per row, in `locale`.
 */
export function localizeText<Text extends object>(
  text: LocalizedText<Text>,
  locale: Locale,
): Text {
  const localized: Record<string, unknown> = {}
  for (const key of Object.keys(text) as Array<Extract<keyof Text, string>>) {
    const pair = text[key] as Localized<unknown>
    localized[key] = locale === 'zh' ? pair.zh : pair.en
  }
  return localized as Text
}

/**
 * Reduce any language tag or idea of a language to what this plugin ships.
 *
 * Only Chinese is special-cased, because English is the fallback: `zh`,
 * `zh-CN`, `zh_Hant` and `ZH` all resolve to Chinese; anything else — including
 * a missing value — resolves to English.
 *
 * @param value - a BCP 47-ish tag, a POSIX locale name, or nothing.
 * @returns the locale this value selects.
 */
export function normalizeLocale(value: string | undefined | null): Locale {
  if (typeof value !== 'string') return 'en'
  const primary = value.trim().toLowerCase().split(/[-_.]/)[0]
  return primary === 'zh' ? 'zh' : 'en'
}

/** Environment variables that name the desktop's language, most specific first. */
const LOCALE_ENV: readonly string[] = ['LC_ALL', 'LC_MESSAGES', 'LANG']

/**
 * What the activation knows about the user's language.
 *
 * Every signal is optional: a headless profile has no stored preference, and a
 * test has no environment, so each one falls through to the next.
 */
export interface LocaleSignals {
  /** The plugin's `language` setting; `auto` or empty follows DSH. */
  override?: string
  /** DSH's stored `locale.preference`, when a client ever wrote one. */
  preference?: string | null
  /** Process environment, for a machine whose DSH never stored a preference. */
  env?: Readonly<Record<string, string | undefined>>
}

/**
 * Decide the language one activation speaks.
 *
 * @param signals - everything known about the user's language.
 * @returns Chinese or English; never anything else.
 */
export function resolveLocale(signals: LocaleSignals = {}): Locale {
  const override = typeof signals.override === 'string' ? signals.override.trim().toLowerCase().split(/[-_]/)[0] : ''
  if (override === 'zh') return 'zh'
  if (override === 'en') return 'en'
  if (typeof signals.preference === 'string' && signals.preference.trim() !== '') {
    return normalizeLocale(signals.preference)
  }
  const env = signals.env ?? {}
  for (const key of LOCALE_ENV) {
    const value = env[key]
    if (typeof value === 'string' && value.trim() !== '') return normalizeLocale(value)
  }
  return 'en'
}
