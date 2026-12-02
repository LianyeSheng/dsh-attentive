/**
 * The `notify` tool and the prompt text that makes it used.
 *
 * A tool description alone rarely gets picked: the model has no reason to prefer
 * composing a notification over simply answering. {@link NOTIFY_GUIDANCE} is the
 * standing instruction that supplies the reason and the triggers, and
 * {@link DECISION_REMINDER} repeats the choice on every request of a turn until
 * a decision is queued.
 *
 * Only the lead of a tree may reach the user. A delegated member gets the tool
 * masked out of its tool table and a guard that denies any stale or inherited
 * call, so a subagent cannot pop a notification on its own.
 */

import type { Options } from './config.ts'
import type { Recorder } from './delivery.ts'
import { resolveLanguage } from './language.ts'
import { LEVELS, notificationText } from './notify.ts'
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

\`notify\` is how you reach a user who is no longer watching this page: one desktop popup carrying the text
you write. The automatic turn-end notice is only a fallback and reuses your last reply, truncated.

**Every turn ends with a notification decision.** Before you write the final answer, either call
\`notify\` with a headline and one line of detail, or call \`notify\` with \`skip: true\` when you decided the
user need not be interrupted. The call is queued and delivered at turn end, so it belongs to the turn that
finishes the work; saying nothing leaves the decision to the blunt fallback.

Say something when:
- the turn took a while (a build, a batch, a migration, a long investigation) and its result matters;
- you are handing back something the user asked to be told about;
- you are blocked, or you must stop early: put the reason in the body;
- you delegate work and the user should know it started or finished.

Choose \`skip: true\` for quick answers inside an active conversation, for a turn that only waits on running
delegated work, and whenever the user is plainly still there and would rather not be interrupted. A failed or
blocked turn notifies anyway.

**Write it short — the popup is a small bubble.** Start the body with what the user must do next (confirm, choose,
paste a path); when there is nothing to do, start with the result. One sentence is best, never more than two.
- \`Confirm and I'll continue with the merge.\`
- \`Merged to main; 47 tests pass.\`
The rest belongs in your reply, not in the popup.
Inside \`run_code\`, call \`tools.notify(...)\` exactly the same way.`

/**
 * Context shown until this turn's notification decision is made.
 *
 * A tool description is not enough on its own: the model finishes a long turn and
 * simply answers, leaving the user to the truncated fallback. This reminder
 * repeats the choice on every request of the turn and disappears as soon as a
 * decision is queued, so it costs nothing once the model acts.
 */
export const DECISION_REMINDER = 'Notification decision pending for this turn: nothing is queued yet. Before your '
  + 'final answer, call `notify` with a headline and one line of detail if the user should be told, or call '
  + '`notify` with `skip: true` if they need not be interrupted. Keep the body to one sentence, starting with the '
  + 'user\'s next action. A failed or blocked turn notifies either way.'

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
      'Queue one desktop notification for the end of this turn. Nothing appears while you work: the queued '
      + 'message is delivered at turn end, replacing the automatic notice, which only reuses your last reply '
      + 'truncated. Use it when the message matters to someone who may have walked away: the work is done, a build '
      + 'failed, a decision is needed, or you are about to stop for a while. The popup is `title` then `body`; '
      + '`title` defaults to this Session title and `body` to the turn summary, so supply whichever slot you want '
      + 'to write and leave the other out. Keep it small: the bubble is tiny, so the body\'s first sentence is what '
      + 'the user must do next (confirm, choose, paste a path), or the result when there is no action — one '
      + 'sentence, never more than two. `level` picks the icon color and the cue; `sound: false` stays silent; '
      + '`skip: true` queues silence instead.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Headline shown in bold, at most 120 characters. Defaults to the Session title. Say what happened, not what tool ran.',
        },
        body: {
          type: 'string',
          description: 'The popup body: its first sentence is what the user must do next (confirm, choose, paste a path), or the result when there is no action. One short sentence, at most two; at most 500 characters. Defaults to the turn summary (your last reply, or the error). Plain text; Markdown characters are stripped.',
        },
        skip: {
          type: 'boolean',
          description: 'Queue silence instead of a message: nothing is sent and the automatic turn-end notice is '
            + 'suppressed. Use it when you decided the user need not be interrupted; a failed or blocked turn still notifies.',
        },
        level: {
          type: 'string',
          enum: Object.keys(LEVELS),
          description: 'success (work finished, rising cue), info or warning (needs the user, rubber-band cue), error (failed, falling cue). Defaults to success.',
        },
        sound: {
          type: 'boolean',
          description: 'Play the cue. Defaults to true; silence still respects do-not-disturb.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args: unknown, value: ToolResult) => {
        // The transcript line speaks the same language as the popup does.
        const { locale } = resolveLanguage(ctx, options)
        const text = notificationText(locale)
        return [{
          type: 'text',
          text: value.queued
            ? text.queued({ level: value.level ?? '', sound: value.sound === true })
            : text.silent(),
        }]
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
      if (exec?.agent !== undefined) {
        const decision: PendingDecision = skip
          ? { skip: true }
          : { title, body, level, withSound }
        turns.setPending(exec.agent.id, decision)
      }
      return skip
        ? { queued: false, skipped: true, reason: 'the lead chose not to notify this turn' }
        : { queued: true, title: plainText(title), body: oneLine(plainText(body)), level, sound: withSound }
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
      return turns.hasPending(session.id) || turns.wasAnnounced(session.id) ? '' : DECISION_REMINDER
    },
  }), 'dsh-attentive progress nudge')
}
