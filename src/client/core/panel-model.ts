/**
 * Panel model: the snapshot the UI renders, the slider ranges and the unit
 * conversions. The store itself lives in panel.ts.
 */

import type { FieldSchema } from './types.js'
import type { FeishuSnapshot } from './connectors.js'
import type { PresenceSnapshot } from './presence.js'

// ---------------------------------------------------------------------------
// Panel state
// ---------------------------------------------------------------------------

/** How far the panel got with the settings service. */
export type PanelStatus = 'loading' | 'ready' | 'unavailable'

/** Everything the Component renders, as one uSES-safe snapshot. */
export interface PanelSnapshot {
  readonly status: PanelStatus
  /** A read failure, or null. */
  readonly error: string | null
  /** Whether the profile accepts writes at all. */
  readonly writable: boolean
  /** The Loader entry id the namespace lives at, once found. */
  readonly ns: string | null
  readonly revision: number
  /** The namespace's volatile form: the only fields this panel may write. */
  readonly fields: Record<string, FieldSchema> | null
  readonly value: Record<string, unknown>
  /** Values written but not yet confirmed by a pushed config reference. */
  readonly pending: Record<string, unknown>
  /** Slider positions in display units while a pointer is still down. */
  readonly drag: Record<string, number>
  /** Per-field failure text, shown under that row. */
  readonly errors: Record<string, string>
  /** Text typed into a row but not written yet. */
  readonly typed: Record<string, string>
  /** The Feishu connector account the row follows. */
  readonly connectors: FeishuSnapshot
  readonly presence: PresenceSnapshot
}

/** The panel's read/write surface for the Component. */
export interface Panel {
  readonly getSnapshot: () => PanelSnapshot
  readonly subscribe: (listener: () => void) => () => void
  /** Start the first read; later visits reuse what it answered. */
  begin(): void
  /** Stop following the connector accounts until the next `begin()`. */
  end(): void
  load(): Promise<void>
  write(field: string, value: unknown): Promise<void>
  drag(field: string, value: number): void
  commit(field: string): Promise<void>
  /** Keep a text value as a draft; the caller writes it on blur or Enter. */
  type(field: string, value: string): void
  /** The draft of a text row, if any. */
  typedOf(field: string): string | undefined
  /** Write the draft of a text row. */
  commitText(field: string): Promise<void>
  /** The value a control shows, in stored units (`activityHoldMs` in ms, `volume` in 0..1). */
  display(field: string): unknown
  /** The slider position in display units while dragging, if any. */
  dragOf(field: string): number | undefined
  /** Replace the published presence snapshot. */
  syncPresence(): void
  /** Republish the current state so every subscriber re-renders. */
  bump(): void
  dispose(): void
}

/** A slider's range in display units (seconds, or percent for the volume). */
export interface SliderSpec {
  readonly field: string
  readonly unit: 'seconds' | 'percent'
  readonly min: number
  readonly max: number
  readonly step: number
}

/** The three sliders, in the order the Settings section shows them. */
export const SLIDERS: readonly SliderSpec[] = [
  { field: 'activityHoldMs', unit: 'seconds', min: 3, max: 600, step: 1 },
  { field: 'presenceWindowMs', unit: 'seconds', min: 1, max: 10, step: 0.5 },
  { field: 'volume', unit: 'percent', min: 0, max: 100, step: 1 },
]

/** What a field shows before the Host has said anything about it. */
export const FALLBACKS: Readonly<Record<string, unknown>> = {
  language: 'auto',
  activityHoldMs: 6000,
  presenceWindowMs: 1500,
  soundEnabled: true,
  volume: 0.85,
  notifyOnCompleted: true,
  notifyOnError: true,
  notifyOnAttention: true,
  notifyOnAborted: false,
  dndNotifyCompleted: false,
  dndNotifyBlocked: false,
  dndNotifyError: false,
  suppressWhileChildrenRun: true,
  debugPresence: false,
  feishuSend: false,
  feishuTarget: '',
}

/** The switches the Notifications section renders, top to bottom. */
export const NOTIFICATION_FIELDS: readonly string[] = [
  'notifyOnCompleted',
  'notifyOnError',
  'notifyOnAttention',
  'notifyOnAborted',
  'suppressWhileChildrenRun',
]

/** The switches the "During Do Not Disturb" section renders, top to bottom. */
export const DND_FIELDS: readonly string[] = [
  'dndNotifyCompleted',
  'dndNotifyBlocked',
  'dndNotifyError',
]

/**
 * Convert a stored value into the slider's display unit.
 *
 * A value above the slider's own range keeps its true position: the row widens
 * its max instead, so a profile that hand-set `presenceWindowMs: 30000` is shown
 * as 30 seconds rather than as a ceiling the profile does not hold.
 *
 * @param spec - the slider.
 * @param stored - the stored value (ms, or 0..1 for the volume).
 * @returns the display value.
 */
export function uiFromStored(spec: SliderSpec, stored: number): number {
  const value = spec.unit === 'percent' ? stored * 100 : stored / 1000
  return Math.max(spec.min, Math.round(value / spec.step) * spec.step)
}

/**
 * Convert a slider's display value back into the stored unit.
 *
 * @param spec - the slider.
 * @param value - the display value.
 * @returns the stored value (whole ms, or 0..1 for the volume).
 */
export function storedFromUi(spec: SliderSpec, value: number): number {
  const bounded = Number.isFinite(value) ? value : spec.min
  return spec.unit === 'percent'
    ? Math.max(0, bounded) / 100
    : Math.round(Math.max(spec.min, bounded) * 1000)
}

/**
 * Keep a number inside a range.
 *
 * @param value - the candidate.
 * @param min - the lower bound.
 * @param max - the upper bound.
 * @returns the bounded value.
 */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/**
 * Format a slider reading without trailing zeroes.
 *
 * @param value - the display value.
 * @returns the number as text (`45`, `1.5`).
 */
export function formatAmount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}
