/**
 * The browser presence heartbeat: visibility, focus and activity hold.
 *
 * The store owns no timers or DOM listeners; apply wires those and calls
 * beat, touch and wake.
 */

// ---------------------------------------------------------------------------
// Presence
// ---------------------------------------------------------------------------

/** What the page believes about the user, re-read on every beat. */
export interface PresenceSnapshot {
  /** Visible, focused, and touched within the hold: the exact heartbeat condition. */
  readonly watching: boolean
  readonly visible: boolean
  readonly focused: boolean
  readonly lastActivityAt: number
  /** `activityHoldMs` as read for this beat, so a slider change is visible at once. */
  readonly holdMs: number
  /** Heartbeats reported while watching, counted since this activation. */
  readonly beats: number
  readonly lastBeatAt: number
  /** The clock reading this snapshot was taken at. */
  readonly now: number
}

/** The heartbeat state the Component subscribes to. */
export interface PresenceStore {
  getSnapshot(): PresenceSnapshot
  subscribe(listener: () => void): () => void
  /** Record an interaction; no notification, the next beat publishes it. */
  touch(): void
  /** Re-read visibility and focus, then notify (focus and visibility changes). */
  wake(): void
  /** One heartbeat: re-read everything, report when watching, notify. */
  beat(): void
  /** Drop every subscriber; listeners and timers belong to the caller. */
  dispose(): void
}

/** What a beat reports and how long the page stays "watched" after a touch. */
export interface PresenceOptions {
  /** `activityHoldMs`, read per beat so a settings change needs no reload. */
  holdMs: () => number
  /** Send one presence report for the main-view Session. */
  report: () => void
}

/**
 * Build the heartbeat state the panel renders and the effect drives.
 *
 * `document.hasFocus()` is read inside every snapshot on purpose: a cached value
 * would disagree with the heartbeat the moment the user clicks another window.
 *
 * @param options - the hold length and the report callback.
 * @returns the subscribable presence state.
 */
export function createPresenceStore(options: PresenceOptions): PresenceStore {
  const listeners = new Set<() => void>()
  let lastActivityAt = Date.now()
  let beats = 0
  let lastBeatAt = 0
  let snapshot = compute(Date.now())

  /**
   * Read the two page-level facts the heartbeat depends on.
   *
   * @returns visibility and window focus, both read live.
   */
  function page(): { visible: boolean; focused: boolean } {
    if (typeof document === 'undefined') return { visible: false, focused: false }
    return {
      visible: document.visibilityState === 'visible',
      focused: typeof document.hasFocus === 'function' ? document.hasFocus() : false,
    }
  }

  /**
   * Take the current snapshot without publishing it.
   *
   * @param now - the clock reading for this snapshot.
   * @returns the state the page is in right now.
   */
  function compute(now: number): PresenceSnapshot {
    const state = page()
    const holdMs = options.holdMs()
    return {
      watching: state.visible && state.focused && now - lastActivityAt <= holdMs,
      visible: state.visible,
      focused: state.focused,
      lastActivityAt,
      holdMs,
      beats,
      lastBeatAt,
      now,
    }
  }

  /**
   * Publish a snapshot and notify every subscriber.
   *
   * @param next - the snapshot to publish.
   */
  function publish(next: PresenceSnapshot): void {
    snapshot = next
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // One crashing subscriber must not strand the rest on a stale snapshot.
      }
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    touch() {
      // Pointer moves arrive in bursts; the next beat publishes the new age.
      lastActivityAt = Date.now()
    },
    wake() {
      const now = Date.now()
      const state = page()
      if (state.visible && state.focused) lastActivityAt = now
      publish(compute(now))
    },
    beat() {
      const now = Date.now()
      const current = compute(now)
      if (current.watching) {
        try {
          options.report()
        } catch {
          // Presence reporting is best effort: never let an error escape.
        }
        beats += 1
        lastBeatAt = now
        publish({ ...current, beats, lastBeatAt })
        return
      }
      publish(current)
    },
    dispose() {
      listeners.clear()
    },
  }
}
