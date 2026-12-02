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
import { localizeText } from './i18n.ts'
import type { Locale, LocalizedText } from './i18n.types.ts'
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

/**
 * Every sentence the notification layer writes itself.
 *
 * This is the resolved shape: text rows are strings and formatter rows are
 * functions. The bilingual table below has the same fields, each carrying its
 * Chinese and English value side by side.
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
  /** Tool result: this call replaced an earlier message; names its title and body. */
  replaced: (parts: { call: number; title: string; body: string }) => string
  /** Tool result: this skip cancels an earlier message; names its title and body. */
  skippedOver: (parts: { call: number; title: string; body: string }) => string
  /** Tool result: this call replaces an earlier skip, which had no text to name. */
  replacedSkip: (parts: { call: number }) => string
  /** Tool result: this skip repeats an earlier skip. */
  skippedOverSkip: (parts: { call: number }) => string
  /** Placeholder for a slot the earlier call left empty. */
  emptySlot: string
}

/** The notification copy in both languages. */
export type LocalizedNotificationText = LocalizedText<NotificationText>

/** The shipped notification copy; one row per sentence this layer writes. */
export const NOTIFICATION_TEXT: LocalizedNotificationText = {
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
  replaced: {
    zh: ({ call, title, body }) => `本轮为第 ${call} 次调用，重复调用会替换上一次调用的提醒内容，上一次调用的标题为：${title}，内容为：${body}。`,
    en: ({ call, title, body }) => `This is call ${call} in this turn; repeating a call replaces the previous reminder — previous title: “${title}”, previous body: “${body}”.`,
  },
  skippedOver: {
    zh: ({ call, title, body }) => `本轮为第 ${call} 次调用，本操作会跳过本轮的提醒，包括上一次的调用，上一次调用的标题为：${title}，内容为：${body}。`,
    en: ({ call, title, body }) => `This is call ${call} in this turn; this skip also clears the previous reminder — previous title: “${title}”, previous body: “${body}”.`,
  },
  replacedSkip: {
    zh: ({ call }) => `本轮为第 ${call} 次调用，本次内容会覆盖上一次调用选择跳过的决定。`,
    en: ({ call }) => `This is call ${call} in this turn; this message replaces the previous decision, which was a skip.`,
  },
  skippedOverSkip: {
    zh: ({ call }) => `本轮为第 ${call} 次调用，本操作会继续跳过本轮的提醒（上一次调用同样选择了跳过）。`,
    en: ({ call }) => `This is call ${call} in this turn; the turn stays silent, as it did after the previous skip.`,
  },
  emptySlot: {
    zh: '（空，回合末沿用默认）',
    en: '(empty; the turn default fills it)',
  },
}

/**
 * Resolve the notification copy for one language.
 *
 * @param locale - the language to speak.
 * @returns plain strings and formatters, ready for {@link planNotification}.
 */
export function notificationText(locale: Locale): NotificationText {
  return localizeText(NOTIFICATION_TEXT, locale)
}

/** What one turn produced, as the plan reads it. */
export interface TurnSnapshot {
  /** Session headline: its title, or the first prompt. */
  label: string
  /** Last assistant text of the turn. */
  detail: string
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
 * @param snapshot - what the turn produced: `{ label, detail }`.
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
