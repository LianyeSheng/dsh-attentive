/**
 * Per-Session turn bookkeeping and the decisions a turn end (or a blocking
 * request) implies.
 *
 * Three things live here, and they are one story: the turn's own state (the
 * first prompt as a label, the last assistant text as a detail, when the turn
 * started), the notification decision the lead queued through the `notify` tool,
 * and the order in which `turn/end` consults them. That order is the plugin's
 * most delicate behaviour:
 *
 * delegated member → lead silence → a decision the block already spoke → the
 * queued message → already announced → silent outcome → waiting on workers →
 * the automatic notice.
 *
 * Approvals and structured questions share the per-Session label and the
 * presence gate, so their popups are built here too; they are notifications
 * about a turn that is still running.
 *
 * A blocking request happens mid-turn, and it both consumes a queued decision
 * (the lead's text rides on the approval popup, because that is the moment the
 * user has to act) and marks the turn as announced. `turn/end` reads that mark:
 * a turn the user was already told about does not repeat itself through the
 * automatic notice, while a new decision written after the block, or a failed,
 * blocked or truncated turn, still speaks.
 */

import type { Options, OptionSource } from './config.ts'
import type { Notify, Recorder } from './delivery.ts'
import { resolveLanguage } from './language.ts'
import { composeNotification, FALLBACK_TITLE, LEVELS, notificationText, planNotification } from './notify.ts'
import { oneLine, plainText, textOf, truncate } from './text.ts'
import type {
  Agent, ApprovalRequest, PluginContext, Session, SessionEvent, SessionTitleService, TurnReason,
  UserQuestionRequest,
} from './types.ts'
import { optionalService } from './types.ts'

/** One Session's turn state. */
export interface TurnState {
  /** First prompt of the Session; the headline when the title service has none. */
  label: string
  /** Last assistant text of the current turn; the body of the automatic notice. */
  detail: string
}

/**
 * One queued notification decision, written by the `notify` tool and consumed
 * at `turn/end`. `skip` means "stay silent", which only silence-able outcomes
 * honour; anything else carries the lead's text and level.
 */
export interface PendingDecision {
  /** True when the lead chose silence for this turn. */
  skip?: true
  title?: string
  body?: string
  /** A {@link LEVELS} key; validated when the tool accepted the call. */
  level?: string
  withSound?: boolean
  /**
   * Monotonic write order, stamped by the queue when the decision arrives.
   *
   * A blocking request compares it with its own announcement mark: anything
   * written later is the lead choosing to speak again.
   */
  seq?: number
}

/**
 * What one queued decision replaced, so the tool can tell the lead.
 *
 * The counter is per Session per turn and resets at `turn/start` and
 * `turn/end`; `previous` is present only while the earlier decision was still
 * waiting to be sent (an approval or question takes it out of the queue).
 */
export interface PendingWrite {
  /** 1-based index of this call within the current turn. */
  call: number
  /** The decision this write replaced, when it was still queued. */
  previous?: PendingDecision
}

/** What the tool needs from the queue, and what the prompt reminder reads. */
export interface TurnQueue {
  /** Queue one decision for the Session of `agentId`, replacing an older one. */
  setPending(agentId: string | number, decision: PendingDecision): PendingWrite
  /** Whether this turn already has a decision, so the reminder can stop. */
  hasPending(sessionId: string | number): boolean
  /** How many assistant responses this turn has completed (0 on its first request). */
  stepsInTurn(sessionId: string | number): number
  /** Take this Session's decision, if any, and forget it. */
  takePending(sessionId: string | number): PendingDecision | undefined
  /** Whether a blocking request already announced this turn to the user. */
  wasAnnounced(sessionId: string | number): boolean
}

/** The turn state machine as the plugin entry point uses it. */
export interface TurnTracker extends TurnQueue {
  /** The state of one Session, created on first use. */
  stateFor(session: Session): TurnState
  /**
   * The Session headline: its title, or the first prompt.
   *
   * @param active - the option snapshot to read the label budget from;
   *   defaults to the activation's values.
   */
  sessionTitleOf(session: Session, state: TurnState, active?: Options): string
  /** Feed one `session/event` through the state machine. */
  handleEvent(session: Session, event: SessionEvent): void
  /** Observe one approval request; never throws and never claims it. */
  observeApproval(request: ApprovalRequest | undefined): void
  /** Observe one structured question; never throws and never claims it. */
  observeQuestion(request: UserQuestionRequest | undefined): void
  /** Drop one Session's state. */
  forget(session: Session): void
  /** Drop every Session's state and every queued decision. */
  clear(): void
}

/** What the tracker needs to run. */
export interface TurnDeps {
  ctx: PluginContext
  /**
   * Live option source. Every decision entry point takes one snapshot before
   * doing anything, so the volatile outcome toggles and the language are the
   * values in effect at that moment.
   */
  options: OptionSource
  record: Recorder
  notify: Notify
}

/**
 * Create the turn tracker.
 *
 * @param deps - the context, options, log writer and the delivery point.
 * @returns the tracker, wired to the Host through its events only.
 */
export function createTurnTracker(deps: TurnDeps): TurnTracker {
  const { ctx, options, record, notify } = deps
  /**
   * Values that decide what activation wired up (the master switch, the lead
   * rule); they only change when the plugin is remounted.
   */
  const activation = options.current()
  /** Per-session turn state: first prompt label, last assistant text, turn start. */
  const turns = new Map<Session, TurnState>()
  /** One queued decision per Session, consumed at `turn/end`. */
  const pending = new Map<string, PendingDecision>()
  /** How many `notify` calls this Session has made in the current turn. */
  const calls = new Map<string, number>()
  /** Assistant responses this Session has completed in the current turn. */
  const steps = new Map<string, number>()
  /** Write order of queued decisions, so a newer one is distinguishable from an older one. */
  let writeSeq = 0
  /**
   * Per-Session mark: the write counter at the moment a blocking request told
   * the user about this turn. Cleared when the turn starts and when it ends.
   */
  const announcedAt = new Map<string, number>()

  const stateFor = (session: Session): TurnState => {
    let state = turns.get(session)
    if (state === undefined) {
      state = { label: '', detail: '' }
      turns.set(session, state)
    }
    return state
  }

  /**
   * Take one Session's queued decision and forget it.
   *
   * A blocking request consumes the queue because the popup it raises is the
   * one the user acts on; leaving the decision behind would make `turn/end`
   * repeat it.
   *
   * @param sessionId - the Session whose queue to drain.
   * @returns the decision, or `undefined` when nothing was queued.
   */
  const takePending = (sessionId: string | number): PendingDecision | undefined => {
    const key = String(sessionId)
    const decision = pending.get(key)
    pending.delete(key)
    return decision
  }

  /**
   * Mark one turn as already announced to the user.
   *
   * @param sessionId - the Session whose turn was announced.
   */
  const markAnnounced = (sessionId: string | number): void => {
    announcedAt.set(String(sessionId), writeSeq)
  }

  /*
   * The default headline: the Session's own title (auto-named from the first
   * prompt), falling back to the first prompt when no title service is present.
   * This is what tells parallel Sessions apart in the popup list.
   */
  const sessionTitle = optionalService<SessionTitleService>(ctx, 'sessionTitle')
  const sessionTitleOf = (session: Session, state: TurnState, active: Options = activation): string => {
    if (sessionTitle !== undefined && typeof sessionTitle.get === 'function') {
      try {
        const title = sessionTitle.get(session)?.title
        if (typeof title === 'string' && oneLine(title) !== '') {
          return truncate(plainText(oneLine(title)), active.labelMaxChars)
        }
      } catch {
        // Fall through to the first prompt; a title failure must not mute the popup.
      }
    }
    return truncate(plainText(oneLine(state.label)), active.labelMaxChars)
  }

  /**
   * Whether this Session still has delegated work running under it.
   *
   * A lead that ends a turn in order to wait for its workers has not finished
   * anything the user needs to hear about; the automatic notice would be a false
   * alarm. A queued message from the lead still goes out.
   */
  const waitingOnChildren = (session: Session): boolean => {
    const root = String(session.id)
    const agents = ctx.agents.list()
    const byId = new Map(agents.map((agent) => [String(agent.id), agent]))
    const parentOf = (agent: Agent): string | undefined => {
      const parent = agent.session?.header?.parentSession
      return parent === undefined ? undefined : String(parent)
    }
    return agents.some((agent) => {
      if (agent.status !== 'running' || String(agent.id) === root) return false
      let parent = parentOf(agent)
      const seen = new Set<string>()
      while (parent !== undefined && !seen.has(parent)) {
        if (parent === root) return true
        seen.add(parent)
        const next = byId.get(parent)
        parent = next === undefined ? undefined : parentOf(next)
      }
      return false
    })
  }

  /**
   * Decide one turn end.
   *
   * @param session - the Session whose turn ended.
   * @param state - its turn state.
   * @param reason - the event's `reason` field.
   */
  const endTurn = (session: Session, state: TurnState, reason: TurnReason | undefined): void => {
    // One snapshot for this decision: the settings page may have written any of
    // the live fields since the previous turn.
    const active = options.current()
    const { locale } = resolveLanguage(ctx, active)
    const text = notificationText(locale)
    const snapshot = { label: sessionTitleOf(session, state, active), detail: state.detail }
    const outcome = reason?.kind
    const key = String(session.id)
    const queued = takePending(key)
    // The counters belong to this turn only, like the queue and the mark.
    calls.delete(key)
    steps.delete(key)
    // The mark belongs to this turn only: a blocking request made it, and both a
    // new turn and this turn end must clear it.
    const announced = announcedAt.get(key)
    announcedAt.delete(key)
    // A failed or blocked turn is exactly the case the model had no chance to
    // announce itself, so it always falls back; the lead's choice only silences
    // a normal finish.
    const autoOutcome = outcome === 'error' || outcome === 'blocked' || outcome === 'max-tokens'
    // Only the three outcomes the settings name may break through
    // do-not-disturb; a truncation or an abort stays silent while the system is
    // quiet.
    const dndException: 'completed' | 'blocked' | 'error' | undefined = outcome === 'completed'
      ? 'completed'
      : outcome === 'blocked' ? 'blocked' : outcome === 'error' ? 'error' : undefined
    state.detail = ''
    // The turn's own default, computed once: a slot the lead left out falls
    // back to it, and it carries the outcome's icon and cue.
    const plan = planNotification(reason, snapshot, active, text)
    const skippedByLead = queued?.skip === true
    if (skippedByLead && !autoOutcome) {
      record('fallback-skipped', { reason: 'queued-skip', session: key, outcome })
      return
    }
    // A decision that was already spoken by a blocking request is not news: its
    // text was the body of that popup. A failed, blocked or truncated turn keeps
    // its own popup even then.
    const alreadySpoken = !autoOutcome && queued !== undefined && announced !== undefined
      && (queued.seq ?? 0) <= announced
    if (alreadySpoken) {
      record('fallback-skipped', { reason: 'announced', session: key, outcome })
      return
    }
    // A failed or blocked turn speaks even when the lead queued silence: the
    // user has to hear about it, unless Do Not Disturb holds it back and the
    // matching exception switch is off.
    if (queued !== undefined && !skippedByLead) {
      // The lead wrote what this turn should say; presence still decides whether
      // the user needs to hear it, and a failure is never silenced. A slot the
      // lead left out falls back to this turn's own default.
      record('queued-send', { session: key, outcome })
      const levelCue = queued.level === undefined ? undefined : LEVELS[queued.level]
      const cue = autoOutcome ? plan?.sound ?? levelCue : levelCue
      notify(session, composeNotification(plan, queued, cue), {
        withSound: queued.withSound,
        ignorePresence: autoOutcome,
        dndException,
      })
      return
    }
    // A blocking request already told the user about this turn, so the automatic
    // notice would repeat it. A failed, blocked or truncated turn still speaks:
    // the user has to know the turn did not finish.
    if (announced !== undefined && !autoOutcome) {
      record('fallback-skipped', { reason: 'announced', session: key, outcome })
      return
    }
    // Nothing queued: the automatic notice, unless this outcome stays silent or
    // the user is watching. Only the fallback is gated by the outcome toggles;
    // a queued message is the lead's explicit choice.
    if (plan === null) return
    // The lead ended a waiting turn: its workers are still running, so this is
    // not a result the user needs to be told about.
    if (!autoOutcome && active.suppressWhileChildrenRun && waitingOnChildren(session)) {
      record('fallback-skipped', { reason: 'children-running', session: key, outcome })
      return
    }
    notify(session, composeNotification(plan, {}, plan.sound), { ignorePresence: autoOutcome, dndException })
  }

  /**
   * Feed one `session/event` through the state machine.
   *
   * @param session - the Session the event belongs to.
   * @param event - the event payload.
   */
  const handleEvent = (session: Session, event: SessionEvent): void => {
    if (!activation.enabled) return
    if (activation.leadOnly && session.header.origin === 'subagent') return
    const state = stateFor(session)

    switch (event.type) {
      case 'user/message': {
        if (state.label === '') state.label = textOf(event.data?.content)
        break
      }
      case 'assistant/message': {
        const text = textOf(event.data?.message?.content)
        if (oneLine(text) !== '') state.detail = text
        steps.set(String(session.id), (steps.get(String(session.id)) ?? 0) + 1)
        break
      }
      case 'turn/start': {
        pending.delete(String(session.id))
        calls.delete(String(session.id))
        steps.delete(String(session.id))
        announcedAt.delete(String(session.id))
        break
      }
      case 'turn/end': {
        endTurn(session, state, event.data?.reason)
        break
      }
      default:
        break
    }
  }

  /** The Session an approval or question request belongs to. */
  const sessionOf = (request: { agent?: Agent } | undefined): Session | undefined =>
    request?.agent?.session as Session | undefined

  /**
   * Fill one slot of a blocking popup.
   *
   * @param value - the lead's text for this slot, when it wrote one.
   * @param fallback - the blocking scenario's own default for the slot.
   * @returns the lead's text, or the default when the slot is empty.
   */
  const slot = (value: string | undefined, fallback: string): string => {
    const clean = value === undefined ? '' : plainText(oneLine(value))
    return clean === '' ? fallback : clean
  }

  /**
   * Observe one approval request.
   *
   * A blocking request happens mid-turn; the client heartbeat still says whether
   * the user is looking at this session, so a focused view keeps it quiet and a
   * user who walked away gets the popup. A decision the lead queued is drained
   * into this popup: it is the moment the user has to act, so its text belongs
   * here, the cue is always `attention`, and `turn/end` no longer repeats it.
   *
   * @param request - the Host's approval request.
   */
  const observeApproval = (request: ApprovalRequest | undefined): void => {
    try {
      const active = options.current()
      if (!active.enabled || !active.notifyOnAttention) return
      const { locale } = resolveLanguage(ctx, active)
      const text = notificationText(locale)
      const session = sessionOf(request)
      const state = session === undefined ? undefined : stateFor(session)
      const queued = session === undefined ? undefined : takePending(session.id)
      const lead = queued === undefined || queued.skip === true ? undefined : queued
      // The Host writes this reason in both languages; the popup speaks the one
      // the notification is written in.
      const display = request?.displayReason
      const reason = locale === 'zh'
        ? display?.zh ?? display?.en ?? request?.reason ?? ''
        : display?.en ?? display?.zh ?? request?.reason ?? ''
      const defaultBody = text.approval({
        tool: request?.toolName ?? '',
        reason: truncate(oneLine(reason), active.detailMaxChars),
      }) || text.approvalFallback
      const defaultTitle = session === undefined || state === undefined
        ? FALLBACK_TITLE
        : sessionTitleOf(session, state, active)
      notify(session, {
        title: slot(lead?.title, defaultTitle),
        body: slot(lead?.body, defaultBody),
        sound: 'attention',
      }, { dndException: 'blocked' })
      if (session !== undefined) markAnnounced(session.id)
    } catch {
      // Observing must never break the approval waterfall.
    }
  }

  /**
   * Observe one structured question.
   *
   * Same contract as {@link observeApproval}: a queued decision rides on the
   * question popup, and the turn is marked as announced.
   *
   * @param request - the Host's question request.
   */
  const observeQuestion = (request: UserQuestionRequest | undefined): void => {
    try {
      const active = options.current()
      if (!active.enabled || !active.notifyOnAttention) return
      const { locale } = resolveLanguage(ctx, active)
      const text = notificationText(locale)
      const session = sessionOf(request)
      const state = session === undefined ? undefined : stateFor(session)
      const queued = session === undefined ? undefined : takePending(session.id)
      const lead = queued === undefined || queued.skip === true ? undefined : queued
      const questions = request?.questions
      const first = questions !== undefined && questions.length > 0 ? questions[0] : undefined
      const defaultBody = truncate(oneLine(first?.question ?? ''), active.detailMaxChars) || text.questionFallback
      const defaultTitle = session === undefined || state === undefined
        ? FALLBACK_TITLE
        : sessionTitleOf(session, state, active)
      notify(session, {
        title: slot(lead?.title, defaultTitle),
        body: slot(lead?.body, defaultBody),
        sound: 'attention',
      }, { dndException: 'blocked' })
      if (session !== undefined) markAnnounced(session.id)
    } catch {
      // Observing must never break the question waterfall.
    }
  }

  return {
    stateFor,
    sessionTitleOf,
    handleEvent,
    observeApproval,
    observeQuestion,
    forget(session: Session): void {
      turns.delete(session)
      pending.delete(String(session.id))
      calls.delete(String(session.id))
      steps.delete(String(session.id))
      announcedAt.delete(String(session.id))
    },
    clear(): void {
      turns.clear()
      pending.clear()
      calls.clear()
      steps.clear()
      announcedAt.clear()
    },
    hasPending(sessionId: string | number): boolean {
      return pending.has(String(sessionId))
    },
    stepsInTurn(sessionId: string | number): number {
      return steps.get(String(sessionId)) ?? 0
    },
    wasAnnounced(sessionId: string | number): boolean {
      return announcedAt.has(String(sessionId))
    },
    takePending,
    setPending(agentId: string | number, decision: PendingDecision): PendingWrite {
      const key = String(agentId)
      const previous = pending.get(key)
      writeSeq += 1
      // The queue stamps the write order; a caller cannot fake a newer decision.
      pending.set(key, { ...decision, seq: writeSeq })
      const call = (calls.get(key) ?? 0) + 1
      calls.set(key, call)
      return { call, previous }
    },
  }
}
