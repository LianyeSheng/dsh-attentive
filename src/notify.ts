/**
 * What one notification says: the automatic plan for a turn outcome, the
 * two-slot composition, and the level table the `notify` tool offers.
 *
 * The headline defaults to the Session title and the body to the turn's own
 * summary. Each outcome also carries its cue key, which selects the cue and the
 * icon; a queued message from the lead may replace either slot, and an outcome
 * that stays silent never reaches the user at all.
 */

import type { Options } from './config.ts'
import type { Cue } from './cues.ts'
import type { NotificationText } from './i18n.ts'
import { oneLine, plainText, truncate } from './text.ts'
import type { TurnReason } from './types.ts'

/** Headline used when a Session has neither a title nor a first prompt. */
export const FALLBACK_TITLE = 'DSH'

/** Levels the `notify` tool accepts, and the cue each one uses. */
export const LEVELS: Record<string, string> = {
  success: 'completed',
  info: 'attention',
  warning: 'attention',
  error: 'error',
}

/** What one turn produced, as the plan reads it. */
export interface TurnSnapshot {
  /** Session headline: its title, or the first prompt. */
  label: string
  /** Last assistant text of the turn. */
  detail: string
  /** How long the turn ran; carried for callers, unused by the plan. */
  elapsedMs?: number
}

/** The outcome's own notification, before the lead's override. */
export interface NotificationPlan {
  title: string
  body: string
  sound: Cue | null
}

/** One complete notification: the two slots plus the cue it plays. */
export interface ComposedNotification {
  title: string
  body: string
  /**
   * A cue key. Anything else — an unknown key, a level name a caller passed by
   * mistake — selects the completion icon and plays nothing.
   */
  sound: string | null
}

/** The slots the lead may write; an empty or missing slot keeps the default. */
export interface NotificationSlots {
  title?: string
  body?: string
}

/**
 * Decide what one turn-end notification says.
 *
 * `titleCompleted`, `titleError` and `titleAttention` pin a fixed headline when
 * set; the `notify` tool then overrides either slot per call.
 *
 * @param reason - the turn's `reason` field from its `turn/end` event.
 * @param snapshot - what the turn produced: `{ label, detail, elapsedMs }`.
 * @param options - resolved options.
 * @param text - the plugin's copy, already picked for the active language.
 * @returns `{ title, body, sound }`, or `null` when this outcome stays silent.
 */
export function planNotification(
  reason: TurnReason | undefined | null,
  snapshot: TurnSnapshot,
  options: Options,
  text: NotificationText,
): NotificationPlan | null {
  const kind = reason !== null && typeof reason === 'object' ? reason.kind : undefined
  const heading = truncate(plainText(oneLine(snapshot.label)), options.labelMaxChars)
  const clean = (text: unknown): string => truncate(oneLine(plainText(text)), options.detailMaxChars)
  /** A pinned title wins over the Session title; an empty setting keeps the title. */
  const headline = (configured: string): string => {
    const pinned = truncate(plainText(oneLine(configured)), 120)
    return pinned !== '' ? pinned : heading
  }
  let title = ''
  let body = ''
  /** Which configured sound this outcome plays; every outcome uses its own cue. */
  let sound: Cue | null = null

  switch (kind) {
    case 'completed':
      if (!options.notifyOnCompleted) return null
      title = headline(options.titleCompleted)
      sound = 'completed'
      body = clean(snapshot.detail)
      break
    case 'error': {
      if (!options.notifyOnError) return null
      title = headline(options.titleError)
      sound = 'error'
      const message = reason?.error?.message
      body = clean(message ?? snapshot.detail) || text.errorFallback
      break
    }
    case 'blocked':
    case 'max-tokens':
      if (!options.notifyOnAttention) return null
      title = headline(options.titleAttention)
      sound = 'attention'
      body = kind === 'blocked' ? text.blocked : text.maxTokens
      break
    case 'aborted':
      if (!options.notifyOnAborted) return null
      title = headline(options.titleAttention)
      sound = 'attention'
      break
    // `interrupted` and `forked` close crash-orphaned or fork-seed turns, never a
    // turn the user is waiting on, so they stay silent.
    default:
      return null
  }

  return { title: title !== '' ? title : FALLBACK_TITLE, body, sound }
}

/**
 * Fill the two template slots every notification renders: `{title}` then `{body}`.
 *
 * Each slot has a default — the Session title and the turn's own summary — and
 * an explicit value replaces the default for that slot alone. That is why the
 * `notify` tool may supply a title without a body (the turn summary fills the
 * body) or a body without a title (the Session title fills the headline).
 *
 * @param planned - the turn's default `{ title, body, sound }`, or `null`.
 * @param override - the lead's `{ title, body }`; empty strings mean "default".
 * @param cue - the sound to play when `planned` supplies none.
 * @returns one complete notification.
 */
export function composeNotification(
  planned: NotificationPlan | null | undefined,
  override: NotificationSlots | null | undefined,
  cue: string | null | undefined,
): ComposedNotification {
  const cleanTitle = (text: unknown): string => truncate(plainText(oneLine(text)), 120)
  const cleanBody = (text: unknown): string => oneLine(plainText(text))
  const title = cleanTitle(override?.title)
  const body = cleanBody(override?.body)
  const plannedTitle = planned?.title === undefined ? FALLBACK_TITLE : cleanTitle(planned.title)
  const plannedBody = planned?.body === undefined ? '' : cleanBody(planned.body)
  return {
    title: title !== '' ? title : plannedTitle,
    body: body !== '' ? body : plannedBody,
    sound: cue ?? planned?.sound ?? null,
  }
}
