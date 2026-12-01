/**
 * Bilingual values and the language this activation speaks.
 *
 * Everything the plugin says on its own — the fallback bodies, the tool result
 * line, the attention reasons — lives in {@link TEXT} as a pair of languages
 * instead of one hard-coded string. A Chinese GUI gets the Chinese value;
 * every other language gets English.
 *
 * The active language is decided once per activation by {@link resolveLocale}:
 * the plugin's own `language` setting wins, then DSH's stored
 * `locale.preference`, then the process environment, and English last.
 */

/** The two languages this plugin ships text in. */
export type Locale = 'zh' | 'en'

/**
 * One value in both languages.
 *
 * The parameter is generic so a table may hold text (`Localized`) or a
 * formatter that needs runtime data (`Localized<(parts) => string>`) and still
 * be picked with the same call.
 */
export interface Localized<T = string> {
  zh: T
  en: T
}

/** Read one bilingual value in a language. */
export function pick<T>(text: Localized<T>, locale: Locale): T {
  return locale === 'zh' ? text.zh : text.en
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

/**
 * The plugin's own copy, in both languages.
 *
 * Keep each value short: it ends up in a desktop popup. Chinese first because
 * this repo's documentation is Chinese; the order carries no meaning.
 */
export interface LocalizedNotificationText {
  /** Body when a turn stopped and cannot continue without the human. */
  blocked: Localized
  /** Body when a turn hit its output ceiling. */
  maxTokens: Localized
  /** Body when a turn failed without an error message. */
  errorFallback: Localized
  /** Body when the agent asks a question whose text is empty. */
  questionFallback: Localized
  /** Body for an approval request that named neither tool nor reason. */
  approvalFallback: Localized
  /** Body for an approval request: the tool it wants to run and why. */
  approval: Localized<(parts: { tool: string; reason: string }) => string>
  /** Tool result: a message was queued for the end of the turn. */
  queued: Localized<(parts: { level: string; sound: boolean }) => string>
  /** Tool result: silence was queued for the end of the turn. */
  silent: Localized<() => string>
}

/**
 * The plugin's copy resolved for one language: every row of
 * {@link LocalizedNotificationText} with its value already picked.
 *
 * This is what a caller writes from, so no call site has to know that a
 * sentence exists in two languages: it asks {@link textFor} once and uses
 * `text.blocked`, `text.queued({ ... })` and so on.
 */
export interface NotificationText {
  /** Body when a turn stopped and cannot continue without the human. */
  blocked: string
  /** Body when a turn hit its output ceiling. */
  maxTokens: string
  /** Body when a turn failed without an error message. */
  errorFallback: string
  /** Body when the agent asks a question whose text is empty. */
  questionFallback: string
  /** Body for an approval request that named neither tool nor reason. */
  approvalFallback: string
  /** Body for an approval request: the tool it wants to run and why. */
  approval: (parts: { tool: string; reason: string }) => string
  /** Tool result: a message was queued for the end of the turn. */
  queued: (parts: { level: string; sound: boolean }) => string
  /** Tool result: silence was queued for the end of the turn. */
  silent: () => string
}

/** The shipped copy; one row per sentence the plugin writes itself. */
export const TEXT: LocalizedNotificationText = {
  blocked: { zh: '需要你的输入才能继续', en: 'Waiting for your input to continue' },
  maxTokens: { zh: '输出达到长度上限，回合被截断', en: 'Output hit the length limit and the turn was cut off' },
  errorFallback: { zh: '回合因错误结束', en: 'The turn ended with an error' },
  questionFallback: { zh: 'DSH 在等你的回答', en: 'DSH is waiting for your answer' },
  approvalFallback: { zh: '等你批准工具调用', en: 'Waiting for your approval' },
  approval: {
    zh: ({ tool, reason }) => [tool === '' ? '' : `工具：${tool}`, reason].filter((part) => part !== '').join('；'),
    en: ({ tool, reason }) => [tool, reason].filter((part) => part !== '').join(' — '),
  },
  queued: {
    zh: ({ level, sound }) => `已排队：回合结束时发送（${level}${sound ? '，带音效' : '，静音'}）`,
    en: ({ level, sound }) => `Queued: sent when the turn ends (${level}${sound ? ', with sound' : ', silent'})`,
  },
  silent: {
    zh: () => '已排队：本回合结束时保持静默',
    en: () => 'Queued: stay silent when this turn ends',
  },
}

/**
 * Pick the whole table for one language.
 *
 * A caller that has already decided which language this activation speaks asks
 * for the table once and reads plain strings and functions from it, so the
 * bilingual shape stays in this module.
 *
 * @param locale - the language to speak.
 * @returns every row of {@link TEXT}, picked for `locale`.
 */
export function textFor(locale: Locale): NotificationText {
  return {
    blocked: pick(TEXT.blocked, locale),
    maxTokens: pick(TEXT.maxTokens, locale),
    errorFallback: pick(TEXT.errorFallback, locale),
    questionFallback: pick(TEXT.questionFallback, locale),
    approvalFallback: pick(TEXT.approvalFallback, locale),
    approval: pick(TEXT.approval, locale),
    queued: pick(TEXT.queued, locale),
    silent: pick(TEXT.silent, locale),
  }
}
