/**
 * Every option of the plugin, the tolerant resolver, and the settings form.
 *
 * A loader row's `config` is hand-editable YAML in a profile, so it is treated
 * as untrusted input: an unknown key is ignored, a value of the wrong type
 * falls back to its default, and activation never fails because of the shape of
 * one row. {@link DEFAULTS} is therefore both the documented option set and the
 * fallback for every field.
 *
 * `Config` is the schema the plugin info page renders. `schemastery` ships with
 * the DSH installation, but this plugin directory lives outside that
 * installation's module resolution path, so the library is required through the
 * Host entry instead of a static import. A bare `node --test` run has no DSH
 * installation behind it and the require throws: `Config` stays undefined, the
 * settings form is simply absent, and the plugin's runtime behaviour is
 * unchanged.
 *
 * A field declared `.volatile()` reaches `apply` as a stable reference instead
 * of a plain value: the Host updates that reference in place when the settings
 * service writes the field, without remounting the plugin. {@link resolveOptions}
 * dereferences such fields, and {@link createOptionSource} reads them again for
 * every decision, so a change applies to the next notification.
 */

import { createRequire } from 'node:module'

import type { ConfigRef } from './types.ts'

/**
 * The settings form, or `undefined` outside a DSH installation.
 *
 * Opaque here on purpose: the type lives in a library this package does not
 * depend on, and the plugin only needs the value to exist for the info page.
 */
let Config: unknown = undefined
try {
  // schemastery ships with DSH; the plugin directory is not on its resolution
  // path, so resolve it from the Host entry instead.
  const requireHost = createRequire(process.argv[1] ?? import.meta.url)
  const z = requireHost('@deepseek-ai/schemastery')
  Config = z.object({
    presenceWindowMs: z.number().min(1000).max(60000).default(1500)
      .description('How recent a client heartbeat must be to count as "watching" (ms). The client reports once a second; below 1000 a heartbeat can be missed, and a larger window keeps a departed user covered for longer.')
      .volatile(),
    // The browser half gates its heartbeat on this; the Host only forwards it, so
    // it is live too: the page reads the reference on every beat.
    activityHoldMs: z.number().min(3000).max(600000).default(6000)
      .description('How long after the last mouse, scroll or key interaction the page still counts as "watching" (ms). Sent to the browser half, so a change applies without a restart.')
      .volatile(),
    debugPresence: z.boolean().default(false)
      .description('Show a live "watching" indicator on the plugin page; the page half reads it and draws the icon.')
      .volatile(),
    notifyOnCompleted: z.boolean().default(true)
      .description('Notify when a turn completes normally.')
      .volatile(),
    notifyOnError: z.boolean().default(true)
      .description('Notify when a turn fails.')
      .volatile(),
    notifyOnAttention: z.boolean().default(true)
      .description('Notify when a turn is blocked or truncated and needs your input.')
      .volatile(),
    notifyOnAborted: z.boolean().default(false)
      .description('Notify when a turn is aborted.')
      .volatile(),
    soundEnabled: z.boolean().default(true)
      .description('Play the reminder cue. Turning it off silences every cue while the popup, the unread mark and the Feishu copy still go out.')
      .volatile(),
    dndNotifyCompleted: z.boolean().default(false)
      .description('During do-not-disturb, still notify when a turn completes normally.')
      .volatile(),
    dndNotifyBlocked: z.boolean().default(false)
      .description('During do-not-disturb, still notify when a turn is blocked or waits for an approval or an answer.')
      .volatile(),
    dndNotifyError: z.boolean().default(false)
      .description('During do-not-disturb, still notify when a turn fails.')
      .volatile(),
    suppressWhileChildrenRun: z.boolean().default(true)
      .description('Stay silent when the lead ends a turn only to wait for its delegated workers.')
      .volatile(),
    volume: z.number().default(0.85)
      .description('Cue volume, from 0 to 1; the platform clamps it.')
      .volatile(),
    feishuSend: z.boolean().default(false)
      .description('Also send every reminder through the Feishu connector (needs a signed-in @deepseek-ai/dsh-feishu account).')
      .volatile(),
    feishuTarget: z.string().default('')
      .description('Feishu receiver for the connector channel: a chat id (oc_…), a user open id (ou_…), or empty to message the signed-in account itself.')
      .volatile(),
    // Picks the language of the text this plugin writes itself; `auto` follows DSH.
    language: z.union(['auto', 'zh', 'en']).default('auto')
      .description('Language for the text the plugin writes itself: auto follows DSH, zh and en force one.')
      .volatile(),
  })
} catch {
  // Bare node (unit tests, a manual import) has no DSH installation: the info
  // page shows no form and the runtime behaviour is unchanged.
}
export { Config }

/** Every option, with the type the resolver guarantees. */
export interface Options {
  enabled: boolean
  notifyOnCompleted: boolean
  notifyOnError: boolean
  notifyOnAttention: boolean
  notifyOnAborted: boolean
  leadOnly: boolean
  command: string
  appName: string
  urgency: string
  timeoutMs: number
  /** Empty means "use the Session title"; set one to pin a fixed headline. */
  titleCompleted: string
  titleError: string
  titleAttention: string
  icon: string
  iconError: string
  iconAttention: string
  sound: string
  soundAttention: string
  soundError: string
  /** Play reminder cue sounds; off silences every cue while popups still go out. */
  soundEnabled: boolean
  volume: number
  player: string
  /** Break through do-not-disturb for normally completed turns. */
  dndNotifyCompleted: boolean
  /** Break through do-not-disturb for blocked turns and blocking requests. */
  dndNotifyBlocked: boolean
  /** Break through do-not-disturb for failed turns. */
  dndNotifyError: boolean
  dndCommand: string
  /** Also send every delivered notification through the Feishu connector. */
  feishuSend: boolean
  /**
   * Feishu receiver: a chat id (`oc_…`), a user open id (`ou_…`), or empty to
   * message the signed-in account itself.
   */
  feishuTarget: string
  tool: boolean
  guidance: boolean
  watchPresence: boolean
  suppressWhileChildrenRun: boolean
  presenceWindowMs: number
  activityHoldMs: number
  /** Draw a live "watching" indicator on the plugin page (page half only). */
  debugPresence: boolean
  labelMaxChars: number
  detailMaxChars: number
  debugLog: string
  language: string
}

/** Defaults for every option; a row's `config` overrides them one by one. */
export const DEFAULTS: Options = {
  enabled: true,
  notifyOnCompleted: true,
  notifyOnError: true,
  notifyOnAttention: true,
  notifyOnAborted: false,
  leadOnly: true,
  command: 'notify-send',
  appName: 'DeepSeek Harness',
  urgency: 'normal',
  timeoutMs: 8000,
  titleCompleted: '',
  titleError: '',
  titleAttention: '',
  icon: 'icons/ok.png',
  iconError: 'icons/error.png',
  iconAttention: 'icons/attention.png',
  sound: 'sounds/bounce.ogg',
  soundAttention: 'sounds/spring.ogg',
  soundError: 'sounds/fail.ogg',
  // Cue sound is on unless the user mutes it from the settings page; the popup
  // and the Feishu copy are unaffected either way.
  soundEnabled: true,
  volume: 0.85,
  player: '',
  // Do-not-disturb is always respected; these three exceptions stay off, so
  // every reminder is held back unless the user opts that outcome back in.
  dndNotifyCompleted: false,
  dndNotifyBlocked: false,
  dndNotifyError: false,
  dndCommand: '',
  // The connector is an extra copy of each notification, not a replacement: the
  // popup still goes out first and the two channels never wait on each other.
  feishuSend: false,
  // Empty means "message the signed-in account", resolved from the CLI's own
  // `auth status`; a chat id reaches a group, a user open id a direct message.
  feishuTarget: '',
  tool: true,
  guidance: true,
  watchPresence: true,
  suppressWhileChildrenRun: true,
  // The web client marks its main view as acknowledged once a second while the
  // page is visible and focused; a heartbeat this recent means "watching".
  presenceWindowMs: 1500,
  // Client-only activity hold: how long after the last mouse/scroll/key
  // interaction the page still counts as "watching". The Host never reads this
  // value; it is volatile in `Config`, so the browser half gets it in its boot
  // entry and a form/slider change applies without a restart.
  activityHoldMs: 6000,
  // Page-half only: the plugin page reads this live field and draws a "watching"
  // indicator, so presence can be checked without reading the debug log.
  debugPresence: false,
  labelMaxChars: 40,
  detailMaxChars: 180,
  debugLog: '',
  // Language for the text the plugin writes itself; `auto` follows DSH's stored
  // preference and then the process environment.
  language: 'auto',
}

/** A reader of one activation's live option values. */
export interface OptionSource {
  /**
   * Resolve every option again, dereferencing the live Config fields.
   *
   * @returns the option values in effect right now.
   */
  current(): Options
}

/**
 * Read one raw option, dereferencing a live Config field.
 *
 * A field declared `.volatile()` in {@link Config} arrives as a stable reference
 * object rather than a value; the settings service updates it in place, and
 * `get()` is the only way to see the current value. A reference whose `get()`
 * throws is treated as absent, so one bad field falls back to its default
 * instead of failing the activation.
 *
 * @param raw - the raw value from the loader row's config.
 * @returns the current plain value, or the raw value when it is not a reference.
 */
function dereference(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') return raw
  const get = (raw as Partial<ConfigRef<unknown>>).get
  if (typeof get !== 'function') return raw
  try {
    return get.call(raw)
  } catch {
    return undefined
  }
}

/**
 * Resolve one row's `config` against {@link DEFAULTS}.
 * Unknown keys and wrong types fall back to the default instead of failing the
 * activation, so a hand-edited profile patch cannot disable the plugin silently.
 * A live reference is dereferenced first, then checked like a plain value.
 *
 * @param config - raw row config, possibly `undefined`.
 * @returns a complete option set.
 */
export function resolveOptions(config: unknown): Options {
  const source = config !== null && typeof config === 'object' ? config as Record<string, unknown> : {}
  const options: Options = { ...DEFAULTS }
  // The loop below keeps DEFAULTS' own type while checking every field against
  // its fallback, so both sides are read through one untyped view.
  const target = options as unknown as Record<string, unknown>
  const fallbacks = DEFAULTS as unknown as Record<string, unknown>
  for (const key of Object.keys(DEFAULTS)) {
    const fallback = fallbacks[key]
    const value = dereference(source[key])
    if (typeof fallback === 'boolean' && typeof value === 'boolean') target[key] = value
    else if (typeof fallback === 'number' && typeof value === 'number' && Number.isFinite(value) && value >= 0) target[key] = value
    else if (typeof fallback === 'string' && typeof value === 'string') target[key] = value
  }
  return options
}

/**
 * Wrap one activation's raw config in a source that reads it afresh.
 *
 * Volatile fields must never be captured once: the Host keeps updating the same
 * reference, so `current()` resolves the whole option set again on every call
 * and a settings change reaches the next notification without a plugin reload.
 * Non-volatile fields resolve to the same value every time, which is exactly
 * the apply-time behaviour the plugin relied on before.
 *
 * @param config - raw row config, possibly `undefined`.
 * @returns a source whose `current()` is safe to call per decision.
 */
export function createOptionSource(config: unknown): OptionSource {
  return {
    current: (): Options => resolveOptions(config),
  }
}
