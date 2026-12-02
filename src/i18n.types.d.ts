/**
 * Shared bilingual vocabulary.
 *
 * This file is the only place the plugin defines what "bilingual" means; it
 * never contains concrete copy. A module that owns text defines its own shape
 * (for example `NotificationText`), derives the bilingual table with
 * `LocalizedText<Shape>`, and keeps the Chinese and English values beside each
 * other in that module.
 */

/** The two languages this plugin ships text in. */
export type Locale = 'zh' | 'en'

/** One value in both languages. */
export interface Localized<Value = string> {
  readonly zh: Value
  readonly en: Value
}

/**
 * Turn a text definition into its bilingual table.
 *
 * Every field becomes a {@link Localized} pair, so
 * `LocalizedText<{ blocked: string }>` is
 * `{ blocked: { zh: string; en: string } }`.
 *
 * The mapped type preserves optional and readonly modifiers of the source.
 */
export type LocalizedText<Text> = {
  readonly [Key in keyof Text]: Localized<Text[Key]>
}
