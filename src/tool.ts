/**
 * The `notify` tool and the prompt text that makes it used.
 *
 * A tool description alone rarely gets picked: the model has no reason to prefer
 * composing a notification over simply answering. {@link NOTIFY_GUIDANCE} is the
 * standing instruction that supplies the reason and the triggers, and
 * {@link DECISION_REMINDER} repeats the choice on every fourth request of a turn
 * until a decision is queued.
 *
 * Only the lead of a tree may reach the user. A delegated member gets the tool
 * masked out of its tool table and a guard that denies any stale or inherited
 * call, so a subagent cannot pop a notification on its own.
 */

import type { Options } from './config.ts'
import type { Recorder } from './delivery.ts'
import { LEVELS } from './notify.ts'
import { oneLine, plainText } from './text.ts'
import type { Agent, Disposer, PluginContext, Session } from './types.ts'
import type { PendingDecision, TurnQueue } from './turn.ts'

/**
 * Standing instruction that makes the tool findable and its moment of use obvious.
 *
 * This section ships to the lead of a tree only; members have no tool, so they
 * are given no text telling them to use one.
 */
export const NOTIFY_GUIDANCE = `## Notifying the user

Every turn ends with a notification decision: call \`notify\` before your final answer. \`notify\` sends one desktop popup;
don't judge whether the turn was long, whether the result matters, or whether the user is still watching — call it
every turn and let the plugin's presence detection decide whether the popup is shown. Use \`skip: true\` only when this
turn should stay silent even if the user is away.

How: call it once per turn — a repeat call replaces the previous one. Keep the body to one short sentence:
the user's next action, or the result when there is none. A failed or blocked turn always notifies.`

/**
 * Context shown until this turn's notification decision is made.
 *
 * A tool description is not enough on its own: the model finishes a long turn and
 * simply answers, leaving the user to the truncated fallback. This reminder
 * repeats the choice on every fourth request of the turn and disappears as soon
 * as a decision is queued, so it costs nothing once the model acts.
 */
export const DECISION_REMINDER = 'Notification decision pending: call `notify` with the result before your final answer.'

/** Show the reminder on every fourth request of a turn, not on every one. */
const REMINDER_EVERY_STEPS = 4

/** What the tool hands back to the Host; `render` turns it into one line. */
export interface ToolResult {
  /** True when a message was queued for the end of the turn. */
  queued: boolean
  /** True when silence was queued instead. */
  skipped?: boolean
  /** Why the call queued silence, for the transcript. */
  reason?: string
  /** Echo of the queued headline, already flattened. */
  title?: string
  /** Echo of the queued body, already flattened. */
  body?: string
  /** The level the call chose. */
  level?: string
  /** Whether the queued message will play a cue. */
  sound?: boolean
  /** 1-based index of this call within the turn; 0 when no agent was given. */
  call?: number
  /** The still-queued decision this call replaced, if there was one. */
  previous?: NotifyPrevious
}

/** The decision a repeat call replaced, flattened for the receipt. */
export interface NotifyPrevious {
  /** The earlier call chose silence. */
  skip: boolean
  /** Earlier title, empty when the earlier call left the slot to the default. */
  title: string
  /** Earlier body, empty when the earlier call left the slot to the default. */
  body: string
}

/** One tool definition, as far as this plugin fills it in. */
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render: (args: unknown, value: ToolResult) => unknown[]
  }
  isConcurrencySafe: () => boolean
  execute: (args: unknown, exec?: { agent?: Agent }) => Promise<ToolResult>
}

/** The tool's own input, which the Host may hand over untyped. */
interface NotifyInput {
  title?: unknown
  body?: unknown
  skip?: unknown
  level?: unknown
  sound?: unknown
}

/**
 * The transcript lines the tool writes back to the agent.
 *
 * A tool result is read by the model, not shown as a user popup, so it is
 * English-only; the popup copy in `notify.ts` stays bilingual.
 */
const RECEIPT_TEXT = {
  queued: ({ level, sound }: { level: string; sound: boolean }): string =>
    `Queued: sent when the turn ends (${level}${sound ? ', with sound' : ', silent'})`,
  silent: (): string => 'Queued: stay silent when this turn ends',
  replaced: ({ call, title, body }: { call: number; title: string; body: string }): string =>
    `This is call ${call} in this turn; repeating a call replaces the previous reminder — previous title: “${title}”, previous body: “${body}”.`,
  skippedOver: ({ call, title, body }: { call: number; title: string; body: string }): string =>
    `This is call ${call} in this turn; this skip also clears the previous reminder — previous title: “${title}”, previous body: “${body}”.`,
  replacedSkip: ({ call }: { call: number }): string =>
    `This is call ${call} in this turn; this message replaces the previous decision, which was a skip.`,
  skippedOverSkip: ({ call }: { call: number }): string =>
    `This is call ${call} in this turn; the turn stays silent, as it did after the previous skip.`,
  emptySlot: '(empty; the turn default fills it)',
}

/** The transcript line for one result; English only, because the model reads it. */
function receiptLine(value: ToolResult): string {
  const call = value.call ?? 0
  const previous = value.previous
  if (call > 1 && previous !== undefined) {
    if (previous.skip) {
      return value.queued ? RECEIPT_TEXT.replacedSkip({ call }) : RECEIPT_TEXT.skippedOverSkip({ call })
    }
    const title = previous.title === '' ? RECEIPT_TEXT.emptySlot : previous.title
    const body = previous.body === '' ? RECEIPT_TEXT.emptySlot : previous.body
    return value.queued ? RECEIPT_TEXT.replaced({ call, title, body }) : RECEIPT_TEXT.skippedOver({ call, title, body })
  }
  return value.queued
    ? RECEIPT_TEXT.queued({ level: value.level ?? '', sound: value.sound === true })
    : RECEIPT_TEXT.silent()
}

/**
 * Register the `notify` tool, when the option leaves it on.
 *
 * @param ctx - the plugin context.
 * @param options - resolved options.
 * @param turns - the queue the tool writes its decision to.
 */
export function registerNotifyTool(ctx: PluginContext, options: Options, turns: TurnQueue): void {
  if (!options.tool) return
  const definition: ToolDefinition = {
    name: 'notify',
    description:
      'Queue one desktop popup for the end of this turn; nothing appears while you work, and the message replaces '
      + 'the automatic turn-end notice. Call it once per turn with the result. `title` defaults to the Session title, '
      + '`body` to the turn summary; the body should be one short sentence. `level` picks the icon and cue; '
      + '`sound: false` silences the cue; `skip: true` queues silence. Only one decision is kept per turn: a repeat '
      + 'call replaces the previous one, `skip: true` included.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Headline, at most 120 characters; defaults to the Session title.',
        },
        body: {
          type: 'string',
          description: 'Body; one short sentence with the next action or the result. At most 500 characters; defaults to the turn summary; plain text.',
        },
        skip: {
          type: 'boolean',
          description: 'Queue silence for this turn; a failed or blocked turn still notifies.',
        },
        level: {
          type: 'string',
          enum: Object.keys(LEVELS),
          description: 'success, info, warning or error; default success.',
        },
        sound: {
          type: 'boolean',
          description: 'Play the cue; default true.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args: unknown, value: ToolResult) => {
        return [{ type: 'text', text: receiptLine(value) }]
      },
    },
    isConcurrencySafe: () => true,
    async execute(args: unknown, exec?: { agent?: Agent }): Promise<ToolResult> {
      const input = (args !== null && typeof args === 'object' ? args : {}) as NotifyInput
      const skip = input.skip === true
      const title = typeof input.title === 'string' ? input.title.trim() : ''
      if (Array.from(title).length > 120) throw new Error('notify: title must be at most 120 characters')
      const level = typeof input.level === 'string' && Object.hasOwn(LEVELS, input.level) ? input.level : 'success'
      const body = typeof input.body === 'string' ? input.body.slice(0, 500) : ''
      const withSound = input.sound !== false
      const decision: PendingDecision = skip
        ? { skip: true }
        : { title, body, level, withSound }
      let call = 0
      let previous: NotifyPrevious | undefined
      if (exec?.agent !== undefined) {
        const written = turns.setPending(exec.agent.id, decision)
        call = written.call
        const before = written.previous
        if (before !== undefined) {
          previous = {
            skip: before.skip === true,
            title: oneLine(plainText(before.title ?? '')),
            body: oneLine(plainText(before.body ?? '')),
          }
        }
      }
      const result: ToolResult = skip
        ? { queued: false, skipped: true, reason: 'the lead chose not to notify this turn', call }
        : { queued: true, title: plainText(title), body: oneLine(plainText(body)), level, sound: withSound, call }
      // Omit the key entirely when nothing was replaced: an undefined property is
      // not lossless JSON and breaks tool-result serialization under run_code.
      if (previous !== undefined) result.previous = previous
      return result
    },
  }
  ctx.effect(() => ctx.tools.register(definition), 'dsh-attentive notify tool')
}

/**
 * Mask the tool out of every delegated member's tool table.
 *
 * A member never notifies: the mask removes the tool so the model does not even
 * see it, and the guard below refuses a call that was inherited or cached before
 * the mask applied. Everything registered here is released on unload.
 *
 * @param ctx - the plugin context.
 * @param options - resolved options.
 * @param record - the debug-log writer.
 */
export function registerMemberMasks(ctx: PluginContext, options: Options, record: Recorder): void {
  if (!options.leadOnly) return
  /** Masks by agent, so a disposal can be matched to the right member. */
  const masks = new Map<Agent, Disposer>()
  const isMember = (agent: Agent | undefined): boolean => agent?.session?.header?.origin === 'subagent'
  const attach = (agent: Agent | undefined): void => {
    if (agent === undefined || !isMember(agent) || masks.has(agent)) return
    try {
      // The Host always attaches a ctx to a live agent; a malformed one throws
      // here and is reported instead of failing the activation.
      const tools = agent.ctx!.tools
      masks.set(agent, tools.restrict({ deny: ['notify'] }))
      record('tool-hidden', { session: String(agent.id) })
    } catch (error) {
      record('tool-hide-failed', { session: String(agent.id), error: String(error) })
    }
  }
  ctx.on('agent/created', (payload: { agent?: Agent }) => {
    attach(payload.agent)
  }, { global: true })
  ctx.on('agent/disposed', (payload: { agent?: Agent }) => {
    const agent = payload.agent
    if (agent === undefined) return
    const dispose = masks.get(agent)
    masks.delete(agent)
    dispose?.()
  }, { global: true })
  ctx.effect(() => () => {
    for (const dispose of masks.values()) dispose()
    masks.clear()
  }, 'dsh-attentive member masks')
  // An agent that already existed before this activation gets the same mask.
  for (const agent of ctx.agents.list()) attach(agent)
  if (options.tool) {
    ctx.tools.guard((exec) => exec.agent !== undefined && isMember(exec.agent) && exec.name === 'notify'
      ? {
        reason: 'Only the lead agent notifies the user. Report assigned results to your parent agent instead.',
        info: { name: 'NotifyError', code: 'NOTIFY_LEAD_ONLY' },
      }
      : undefined)
  }
}

/**
 * Register the standing instruction and the long-turn nudge.
 *
   * Both go to the only agent that can act on them: the lead of a tree. Members
   * have no `notify` tool, so they are given neither text.
   *
   * The decision reminder is a nudge toward a choice the model has not made yet.
   * It disappears as soon as a decision is queued, and also once a blocking
   * request has spoken to the user about this turn — repeating it then would ask
   * for a decision the user already has on screen.
 *
 * @param ctx - the plugin context.
 * @param options - resolved options.
 * @param turns - the queue the reminder reads.
 */
export function registerGuidance(ctx: PluginContext, options: Options, turns: TurnQueue): void {
  // Both halves describe a tool: with the tool switched off the standing
  // instruction would ask the model to call something that does not exist, so
  // the guidance follows the tool rather than outliving it.
  if (!options.guidance || !options.tool) return
  const isMemberSession = (session: Session | undefined): boolean => session?.header?.origin === 'subagent'
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'dsh-attentive:guidance',
    order: 3200,
    interpolate: false,
    text: ({ session }) => (isMemberSession(session) ? '' : NOTIFY_GUIDANCE),
  }), 'dsh-attentive guidance')
  ctx.effect(() => ctx.systemPrompt.context({
    name: 'dsh-attentive:decision',
    order: 130,
    interpolate: false,
    text: ({ session }) => {
      if (session === undefined || isMemberSession(session)) return ''
      if (turns.hasPending(session.id) || turns.wasAnnounced(session.id)) return ''
      // One in four: a quarter of the prompt cost, and the nudge still lands late in the turn.
      return turns.stepsInTurn(session.id) % REMINDER_EVERY_STEPS === 0 ? DECISION_REMINDER : ''
    },
  }), 'dsh-attentive progress nudge')
}
