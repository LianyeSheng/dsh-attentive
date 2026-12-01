/**
 * Presence: is the human looking at this Session right now?
 *
 * The web client marks its main view's Session as acknowledged once a second
 * while its page is visible and focused, and `sessionStatus.follow()` delivers
 * each of those as a `changed` frame. A recent frame is therefore a
 * Host-observed heartbeat — "the user is looking at this session right now" —
 * and no turn bookkeeping is involved. `follow()` is callable from the Host
 * because `remoteAccess.allows()` returns true outside a Remote invocation. A
 * `baseline` frame only replays stored state, never a live sighting, so it is
 * not a heartbeat.
 *
 * A popup the user is already watching is noise, so every notification is gated
 * on this. Failures, blocked turns and questions bypass the gate where the
 * caller says so.
 */

import type { OptionSource } from './config.ts'
import type { Recorder } from './delivery.ts'
import type { PluginContext, Session, SessionStatusService } from './types.ts'
import { optionalService } from './types.ts'

/** The presence feed as the rest of the plugin sees it. */
export interface Presence {
  /** True when a client heartbeat for this Session is inside the window. */
  watching(session: Session | undefined): boolean
  /** Stop the feed and forget every heartbeat; called when the plugin unloads. */
  stop(): void
}

/**
 * Subscribe to the heartbeat feed and judge presence.
 *
 * Nothing is subscribed when the master switch is off or the composition has no
 * `sessionStatus` service: a headless profile simply has no heartbeat, so
 * `watching()` answers false forever.
 *
 * @param ctx - the plugin context.
 * @param options - live option source; `presenceWindowMs` is read per judgement
 *   so a settings change applies to the next notification.
 * @param record - the debug-log writer.
 * @returns the presence judge, with a disposer for the feed.
 */
export function createPresence(ctx: PluginContext, options: OptionSource, record: Recorder): Presence {
  /** When a client last reported that it is looking at each Session. */
  const lastSeen = new Map<string, number>()
  /** Set when the plugin unloads, so the feed loop stops early. */
  let stopped = false

  // `watchPresence` decides which services are wired at activation, so it stays
  // an apply-time decision; only the heartbeat window is live.
  const watchPresence = options.current().watchPresence
  const sessionStatus = watchPresence ? optionalService<SessionStatusService>(ctx, 'sessionStatus') : undefined
  if (sessionStatus !== undefined && typeof sessionStatus.follow === 'function') {
    const controller = new AbortController()
    ctx.effect(() => () => {
      controller.abort()
    }, 'dsh-attentive presence')
    void (async () => {
      try {
        for await (const frame of sessionStatus.follow(controller.signal)) {
          if (stopped) return
          // Only a live sighting counts; the baseline replay is stored state.
          if (frame?.type === 'changed' && frame.state !== undefined) {
            lastSeen.set(String(frame.state.sessionId), Date.now())
          }
        }
      } catch (error) {
        record('presence-failed', { error: String(error) })
        ctx.logger?.warn?.('dsh-attentive: session read feed unavailable; presence detection is off', error)
      }
    })()
  }

  /**
   * Judge one Session against the heartbeat window.
   *
   * @param session - the Session a notification belongs to; `undefined` is never
   *   watched.
   * @returns true when the user is watching and the popup would be noise.
   */
  const watching = (session: Session | undefined): boolean => {
    if (!watchPresence || session === undefined) return false
    const at = lastSeen.get(String(session.id))
    return at !== undefined && Date.now() - at <= options.current().presenceWindowMs
  }

  const stop = (): void => {
    stopped = true
    lastSeen.clear()
  }

  return { watching, stop }
}
