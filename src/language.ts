/**
 * Which language this activation speaks, and where that answer came from.
 *
 * The plugin's own sentences are bilingual ({@link TEXT}), so every notification
 * needs one language before it is composed. Three signals decide it, in order:
 *
 * 1. the plugin's `language` setting, when it names one;
 * 2. DSH's stored language preference — the value the browser half uses;
 * 3. the process environment.
 *
 * Step 2 has two homes in DSH, and both are tried: `clientModules.graph()`
 * publishes the locale plugin's browser-synced volatile Config (the value the
 * page itself reads), while `settings.describe()` reports the same preference as
 * it stands in the profile's user settings document. A Host-only profile has
 * neither, which is why the environment is the last resort. Every probe is
 * contained: a missing, throwing or reshaped service means "this step has no
 * answer", never a failed activation.
 *
 * The language is recomputed for every notification, so switching it in the
 * settings page applies to the next popup without a reload. Only the DSH
 * preference read is cached, because `describe()` walks every profile entry.
 */

import type { Options } from './config.ts'
import { resolveLocale, textFor, type Locale, type NotificationText } from './i18n.ts'
import type { ClientModulesService, PluginContext, SettingsService } from './types.ts'
import { optionalService } from './types.ts'

/** How long a stored-preference read is reused; `describe()` is a walk, not a lookup. */
const PREFERENCE_TTL_MS = 1000

/** Where a language preference was read from. */
export type LocaleSource = 'client-modules' | 'settings' | 'none'

/** The stored preference and the probe that found it. */
export interface LocaleReading {
  /** DSH's stored language preference, or `undefined` when no probe found one. */
  preference: string | undefined
  /** Which probe answered; `none` when both came back empty. */
  source: LocaleSource
}

/** The language one notification speaks, its copy, and the probe behind it. */
export interface ResolvedText {
  /** The language to write this notification in. */
  locale: Locale
  /** {@link TEXT} picked for `locale`. */
  text: NotificationText
  /** Which probe supplied the preference: `client-modules`, `settings` or `none`. */
  source: LocaleSource
}

/**
 * Recognise a locale row by its last name segment.
 *
 * The graph publishes package names (`@deepseek-ai/dsh-client-locale`) while a
 * loader entry id is short (`locale`), so an exact id would only work in one of
 * the two worlds. The `preference` field alone cannot identify the row: the theme
 * plugin carries a `preference` too, and reading it would pin every desktop to
 * English.
 */
const LOCALE_ROW_SUFFIX = /(?:^|-)locale$/u

/**
 * Whether an id names the locale plugin.
 *
 * @param id - a graph row's package name or a profile entry id.
 * @returns true for `locale`, `dsh-locale` and `@scope/dsh-client-locale`.
 */
function isLocaleRowId(id: unknown): boolean {
  if (typeof id !== 'string') return false
  const base = id.slice(id.lastIndexOf('/') + 1).trim().toLowerCase()
  return LOCALE_ROW_SUFFIX.test(base)
}

/**
 * Read a non-empty language preference out of a config-shaped value.
 *
 * @param value - `{ preference }` from the graph row or the settings section.
 * @returns the preference, or `undefined` when the shape does not carry one.
 */
function preferenceOf(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const preference = (value as { preference?: unknown }).preference
  return typeof preference === 'string' && preference.trim() !== '' ? preference : undefined
}

/**
 * The preference as the browser half sees it: the locale plugin's synced values.
 *
 * @param ctx - the plugin context.
 * @returns the preference, or `undefined` when there is no client module graph
 *   or it carries no locale row.
 */
function clientModulesPreference(ctx: PluginContext): string | undefined {
  const modules = optionalService<ClientModulesService>(ctx, 'clientModules')
  if (modules === undefined || typeof modules.graph !== 'function') return undefined
  const entries = modules.graph()?.entries
  if (!Array.isArray(entries)) return undefined
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || !isLocaleRowId(entry.id)) continue
    const preference = preferenceOf(entry.config)
    if (preference !== undefined) return preference
  }
  return undefined
}

/**
 * The preference as the profile's user settings document stores it.
 *
 * The namespace is the profile entry id, and the locale bundle inserts that row
 * as `locale`; a profile that renamed the entry is left to the other probes.
 *
 * @param ctx - the plugin context.
 * @returns the preference, or `undefined` when no settings service or row exists.
 */
function settingsPreference(ctx: PluginContext): string | undefined {
  const settings = optionalService<SettingsService>(ctx, 'settings')
  if (settings === undefined || typeof settings.describe !== 'function') return undefined
  const rows = settings.describe()
  if (!Array.isArray(rows)) return undefined
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || row.ns !== 'locale') continue
    const preference = preferenceOf(row.value)
    if (preference !== undefined) return preference
  }
  return undefined
}

/**
 * Read the stored language preference, trying each home in turn.
 *
 * @param ctx - the plugin context.
 * @returns the preference and the probe that answered.
 */
export function readLocalePreference(ctx: PluginContext): LocaleReading {
  try {
    const preference = clientModulesPreference(ctx)
    if (preference !== undefined) return { preference, source: 'client-modules' }
  } catch {
    // A probe that throws is a probe with no answer; the next one still runs.
  }
  try {
    const preference = settingsPreference(ctx)
    if (preference !== undefined) return { preference, source: 'settings' }
  } catch {
    // Same containment: a missing or reshaped settings service never mutes the plugin.
  }
  return { preference: undefined, source: 'none' }
}

/** Last stored-preference read: the context it was taken on, when, and the answer. */
let cachedReading: { ctx: PluginContext; at: number; reading: LocaleReading } | undefined

/**
 * {@link readLocalePreference}, reused for one second.
 *
 * The cache is keyed by the context it was read on, so a reloaded plugin (or a
 * test with a fresh context) never inherits another activation's answer.
 *
 * @param ctx - the plugin context.
 * @returns the stored preference, at most one second old.
 */
function storedPreference(ctx: PluginContext): LocaleReading {
  const now = Date.now()
  if (cachedReading !== undefined && cachedReading.ctx === ctx && now - cachedReading.at < PREFERENCE_TTL_MS) {
    return cachedReading.reading
  }
  const reading = readLocalePreference(ctx)
  cachedReading = { ctx, at: now, reading }
  return reading
}

/**
 * Decide the language and pick the copy for one notification.
 *
 * @param ctx - the plugin context.
 * @param options - resolved options; `language` overrides the stored preference.
 * @returns `{ locale, text, source }`, computed afresh for every notification.
 */
export function resolveText(ctx: PluginContext, options: Options): ResolvedText {
  const { preference, source } = storedPreference(ctx)
  const locale = resolveLocale({ override: options.language, preference, env: process.env })
  return { locale, text: textFor(locale), source }
}
