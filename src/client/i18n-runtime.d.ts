/**
 * The runtime helpers injected into dist/client.js by the build.
 *
 * They live in src/i18n.ts and are copied in as a plain function block, so the
 * client source sees them as globals rather than imports.
 */

import type { Locale, LocalizedText } from '../i18n.types.js'

declare global {
  function localizeText<Text extends object>(text: LocalizedText<Text>, locale: Locale): Text
  function resolveLocale(signals?: {
    override?: string
    preference?: string | null
  }): Locale
}

export {}
