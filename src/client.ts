/**
 * dsh-attentive browser half: the presence heartbeat and the settings panel on the
 * plugin's own detail page.
 *
 * The heartbeat reports, once a second, that the main-view Session is being
 * watched — the page is visible, the window focused, and the user touched the
 * page within `activityHoldMs` — so completions that arrive while the user is
 * looking at them do not raise a reminder. Switching to another window or
 * workspace drops the heartbeat even though the document keeps focus. The Host
 * clamps `throughTurn` to the Session's completed turn, and `acknowledge` never
 * clears a manual unread mark.
 *
 * The same decision drives the Developer section's indicator, so what the page
 * shows is exactly what the Host is told: one {@link PresenceStore} owns it, the
 * beat writes its snapshot, and the panel only reads it.
 *
 * The panel writes through `ctx.remote.settings`. A profile's Loader entry id is
 * not portable (`include:dsh-attentive` here, something else elsewhere), so the
 * namespace is found at runtime, and only the fields the Host declares volatile
 * are editable: those are what the browser receives in its boot entry, and what a
 * write applies without a restart. A successful write comes back as a pushed
 * config reference rather than a refetch.
 *
 * A fourth section carries the optional Feishu reminder switch. It is live only
 * while this DSH build exposes the `connectorAccounts` Remote and the Feishu
 * account reports `connected`; the account stream is followed from the section's
 * first mount, never from activation, and aborted when the section goes away.
 *
 * Static client module: no runtime imports, no exports, no JSX. A type-only
 * import is erased, the panel copy lives in this file, and the build injects
 * only the generic text resolver into the built script. React and the module
 * loader arrive through the factory's `require`, and the Component is built
 * with `React.createElement`, so the built `dist/client.js` stays a single
 * script that registers itself when the bundle is evaluated.
 */

/** Shared bilingual types; type-only, erased from the static bundle. */
import type { Locale, LocalizedText } from './i18n.types.js'

/** Package name the panel answers to; also the client module id. */
const PACKAGE = 'dsh-attentive'

/** Field name of the panel's own developer switch. */
const DEBUG_FIELD = 'debugPresence'

/** Heartbeat interval the Host's `presenceWindowMs` default is tuned against. */
const BEAT_MS = 1000

/** Config field of the optional Feishu reminder switch. */
const FEISHU_SEND = 'feishuSend'

/** Config field of the optional Feishu receiver; empty sends to the signed-in user. */
const FEISHU_TARGET = 'feishuTarget'

/** Package name of the official Feishu connector bundle. */
const FEISHU_PACKAGE = '@deepseek-ai/dsh-feishu'

/** How long the account stream may stay silent before the row reads as disconnected. */
const CONNECTOR_FIRST_FRAME_MS = 5000

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

/** Every string the detail-page panel renders. */
interface UiCopy {
  /** Also the slot entry's label and the reuse of it as the first section title. */
  readonly settingsTitle: string
  readonly notificationsTitle: string
  readonly developerTitle: string
  readonly languageLabel: string
  readonly languageDescription: string
  readonly languageAuto: string
  readonly connectorsTitle: string
  readonly feishuLabel: string
  readonly feishuDescription: string
  readonly feishuNoConnectors: string
  readonly feishuNotInstalled: string
  readonly feishuChecking: string
  readonly feishuDisconnected: string
  readonly feishuUnsupported: string
  readonly receiverLabel: string
  /** Template with `{name}`. */
  readonly receiverPlaceholder: string
  readonly receiverSelf: string
  readonly activityHoldLabel: string
  readonly activityHoldDescription: string
  readonly presenceWindowLabel: string
  readonly presenceWindowDescription: string
  readonly volumeLabel: string
  readonly volumeDescription: string
  readonly soundLabel: string
  readonly muteSound: string
  readonly unmuteSound: string
  readonly notifyOnCompleted: string
  readonly notifyOnError: string
  readonly notifyOnAttention: string
  readonly notifyOnAborted: string
  readonly respectDnd: string
  readonly suppressWhileChildrenRun: string
  readonly debugPresence: string
  readonly debugPresenceDescription: string
  readonly watching: string
  readonly away: string
  readonly hiddenDetail: string
  /** Template with `{seconds}`. */
  readonly watchingDetail: string
  /** Template with `{seconds}`. */
  readonly idleDetail: string
  /** Template with `{count}`. */
  readonly beatsDetail: string
  /** Template with `{amount}`. */
  readonly seconds: string
  /** Template with `{amount}`. */
  readonly percent: string
  readonly loading: string
  readonly unavailable: string
  readonly notWritable: string
  /** Template with `{reason}`. */
  readonly writeFailed: string
}

/**
 * The generic helpers are injected from dist/i18n.js by
 * scripts/build-client-copy.mjs; the client is a classic script and cannot
 * import the Host module at runtime.
 */
declare function localizeText<Text extends object>(text: LocalizedText<Text>, locale: Locale): Text
declare function resolveLocale(signals?: {
  override?: string
  preference?: string | null
}): Locale

/** The panel copy in both languages. */
const UI_TEXT: LocalizedText<UiCopy> = {
  settingsTitle: { zh: "设置", en: "Settings" },
  notificationsTitle: { zh: "通知", en: "Notifications" },
  developerTitle: { zh: "开发者", en: "Developer" },
  languageLabel: { zh: "语言", en: "Language" },
  languageDescription: { zh: "插件自己写的文字语言；自动跟随 DSH 界面", en: "Language of the text this plugin writes; Auto follows the DSH interface" },
  languageAuto: { zh: "自动", en: "Auto" },
  connectorsTitle: { zh: "连接器", en: "Connectors" },
  feishuLabel: { zh: "飞书提醒", en: "Feishu reminders" },
  feishuDescription: { zh: "通过已授权的飞书连接器再发一份提醒，离开电脑也能收到。", en: "Also send every reminder through the authorized Feishu connector, so it reaches you while you are away." },
  feishuNoConnectors: { zh: "这个 DSH 版本没有连接器，暂时用不了。", en: "This DSH version has no connectors, so this stays off." },
  feishuNotInstalled: { zh: "先去「连接器」安装飞书连接器。", en: "Install the Feishu connector in Connectors first." },
  feishuChecking: { zh: "正在检查飞书连接…", en: "Checking the Feishu connection…" },
  feishuDisconnected: { zh: "先去「连接器 → 飞书」完成授权。", en: "Authorize Feishu in Connectors first." },
  feishuUnsupported: { zh: "当前版本不支持", en: "This version does not support it." },
  receiverLabel: { zh: "接收者（可选）", en: "Receiver (optional)" },
  receiverPlaceholder: { zh: "留空 = 发给我自己（{name}）", en: "Empty = send to me ({name})" },
  receiverSelf: { zh: "当前登录账号", en: "the signed-in account" },
  activityHoldLabel: { zh: "离开间隔", en: "Idle hold" },
  activityHoldDescription: { zh: "最后一次交互之后多久仍算正在看", en: "How long after the last interaction the page still counts as watching" },
  presenceWindowLabel: { zh: "静音窗口", en: "Presence window" },
  presenceWindowDescription: { zh: "心跳的有效期，过期就当作你已经离开", en: "How long a heartbeat stays valid before you count as away" },
  volumeLabel: { zh: "音量", en: "Volume" },
  volumeDescription: { zh: "提醒音的音量", en: "Volume of the reminder sound" },
  soundLabel: { zh: "声音", en: "Sound" },
  muteSound: { zh: "静音", en: "Mute" },
  unmuteSound: { zh: "开启声音", en: "Turn sound on" },
  notifyOnCompleted: { zh: "完成时提醒", en: "Notify when a turn completes" },
  notifyOnError: { zh: "出错时提醒", en: "Notify when a turn fails" },
  notifyOnAttention: { zh: "需要你时提醒", en: "Notify when a turn needs you" },
  notifyOnAborted: { zh: "中断时提醒", en: "Notify when a turn is interrupted" },
  respectDnd: { zh: "勿扰时静音", en: "Stay silent while Do Not Disturb is on" },
  suppressWhileChildrenRun: { zh: "等子代理时静音", en: "Stay silent while child agents run" },
  debugPresence: { zh: "调试模式", en: "Debug mode" },
  debugPresenceDescription: { zh: "在这个页面显示实时的心跳判定", en: "Show the live heartbeat decision on this page" },
  watching: { zh: "正在看", en: "Watching" },
  away: { zh: "没在看", en: "Not watching" },
  hiddenDetail: { zh: "页面不可见或未聚焦", en: "Page hidden or unfocused" },
  watchingDetail: { zh: "心跳正常 · 最近一次交互 {seconds} 秒前", en: "Heartbeat healthy · last interaction {seconds}s ago" },
  idleDetail: { zh: "超过 {seconds} 秒没有交互", en: "No interaction for over {seconds}s" },
  beatsDetail: { zh: "已上报心跳 {count} 次", en: "Heartbeats reported: {count}" },
  seconds: { zh: "{amount} 秒", en: "{amount} s" },
  percent: { zh: "{amount}%", en: "{amount}%" },
  loading: { zh: "正在读取设置…", en: "Reading settings…" },
  unavailable: { zh: "这个 profile 没有启用设置服务，改不了", en: "This profile runs no settings service, so these controls cannot change" },
  notWritable: { zh: "这个 profile 里改不了这个字段", en: "This profile cannot change this field live" },
  writeFailed: { zh: "没保存成功：{reason}", en: "Could not save: {reason}" },
}

/** The panel copy for one language. */
function uiText(locale: Locale): UiCopy {
  return localizeText(UI_TEXT, locale)
}

/** Fill one `{key}` template from the panel copy. */
function format(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''))
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/** One live Session row; only the main-view retention matters here. */
interface ClientSessionRow {
  id: string | number
  retainedBy?: { mainView?: number }
}

/** `ctx.sessions`: the client store, read for the main-view Session. */
interface ClientSessions {
  list: {
    getSnapshot(): { byId?: Record<string, ClientSessionRow> | null } | undefined
  }
}

/** `ctx.remote.sessionStatus`: the Host's read-position marks. */
interface ClientSessionStatus {
  mark(id: string | number, payload: { type: string; throughTurn: number }): Promise<unknown>
}

/** One namespace of the settings describe answer, as far as this panel reads it. */
interface NamespaceView {
  readonly ns?: string
  readonly revision?: number
  readonly schema?: unknown
  readonly value?: unknown
}

/** The `settings/describe` answer; `ok`/`error` envelopes are unwrapped earlier. */
interface DescribeValue {
  readonly writable?: boolean
  readonly namespaces?: readonly NamespaceView[]
}

/** `ctx.remote.settings`: the only write path the browser half has. */
interface ClientSettingsRemote {
  describe(): Promise<unknown>
  update(ns: string, patch: Record<string, unknown>, expectedRevision: number | undefined): Promise<unknown>
}

/** One localized string as the connector registry sends it. */
type LocalizedTextValue = string | { readonly en: string; readonly [locale: string]: string }

/** The parts of one connector account entry this panel reads. */
interface ConnectorAccountEntry {
  readonly key?: string
  readonly packageName?: string
  readonly copy?: {
    readonly title?: LocalizedTextValue
    readonly hint?: LocalizedTextValue
  }
  readonly display?: {
    readonly phase?: string
    readonly status?: LocalizedTextValue
    readonly detail?: LocalizedTextValue
  }
}

/** One published account snapshot, as far as this panel reads it. */
interface ConnectorAccountsView {
  readonly accounts?: readonly ConnectorAccountEntry[]
}

/** `ctx.remote.connectorAccounts`: only the account stream is needed here. */
interface ClientConnectorAccountsRemote {
  watch(signal: AbortSignal): AsyncIterable<ConnectorAccountsView>
}

/** `ctx.remote`: the generated Remote namespaces this half calls. */
interface ClientRemote {
  sessionStatus: ClientSessionStatus
  settings: ClientSettingsRemote
  /** Absent in a profile that mounts no connectors. */
  connectorAccounts?: ClientConnectorAccountsRemote
}

/** One registered `plugins.detail.section` registration, as far as this file passes it. */
interface ClientSlotRegistry {
  inject(slot: string, callback: () => () => void): unknown
  register(options: {
    name: string
    id: string
    order: number
    label?: () => string
  }, component: (props: SectionProps) => unknown): () => void
}

/** `ctx.locale`: the DSH interface language. */
interface ClientLocale {
  getLocale(): { active?: string } | undefined
  subscribe(listener: () => void): () => void
}

/** The minimal client context this plugin uses. */
interface ClientContext {
  effect(effect: () => (() => void) | undefined | void, label?: string): unknown
  sessions: ClientSessions
  remote: ClientRemote
  slots: ClientSlotRegistry
  locale: ClientLocale
  /** Read an optional service; used for the Remote namespace the panel needs. */
  get?(name: string): unknown
}

/**
 * Resolve the settings Remote namespace without declaring it a hard dependency.
 *
 * The heartbeat is the core of this half and has to work in a profile that
 * mounts no settings page at all: a missing namespace leaves the panel's
 * controls disabled instead of blocking activation of the whole client module.
 *
 * @param ctx - the client context.
 * @returns the namespace, or `undefined` when this page cannot write config.
 */
function settingsRemoteOf(ctx: ClientContext): ClientSettingsRemote | undefined {
  const direct = ctx.get?.('remote.settings')
  if (direct !== undefined) return direct as ClientSettingsRemote
  const remote = ctx.remote as Partial<ClientRemote> | undefined
  return remote?.settings
}

/**
 * Resolve the connector-accounts Remote namespace without requiring it.
 *
 * The namespace exists only in a DSH build that ships connectors, so a profile
 * without it leaves the Feishu row disabled with its own explanation instead of
 * blocking activation of the whole client module.
 *
 * @param ctx - the client context.
 * @returns the namespace, or `undefined` when this DSH has no connectors.
 */
function connectorAccountsRemoteOf(ctx: ClientContext): ClientConnectorAccountsRemote | undefined {
  const direct = ctx.get?.('remote.connectorAccounts')
  if (direct !== undefined) return direct as ClientConnectorAccountsRemote
  const remote = ctx.remote as Partial<ClientRemote> | undefined
  return remote?.connectorAccounts
}

/** The plugin's browser-synced Config: top-level volatile fields as references. */
interface ClientConfig {
  readonly [field: string]: unknown
}

/** What the detail page says it is about. */
interface ClientSubject {
  readonly kind?: string
  readonly pkg?: { readonly name?: string }
  readonly row?: { readonly rowId?: string }
  readonly id?: string
}

/** Owner props of a detail contribution. */
interface SectionProps {
  readonly subject?: ClientSubject
}

/** The React surface this file uses; the module table supplies the real package. */
interface ClientReact {
  createElement(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]): unknown
  useRef<T>(initial: T): { current: T }
  useEffect(effect: () => (() => void) | undefined, deps?: readonly unknown[]): void
  useSyncExternalStore(
    subscribe: (listener: () => void) => () => void,
    getSnapshot: () => unknown,
  ): unknown
}

/** The client module loader: one entry per plugin, built at page load. */
declare global {
  interface Window {
    __ModuleLoader__: {
      load(entry: { id: string; factory: (require: (specifier: string) => unknown) => unknown }): void
    }
  }
}

/** A value the Remote layer may answer with, and the envelope it may wrap it in. */
type RemoteAnswer<T> =
  | T
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error?: { readonly code?: string; readonly message?: string } }

/** One field of the namespace's volatile form schema. */
interface FieldSchema {
  readonly default?: unknown
}

// ---------------------------------------------------------------------------
// Small value helpers
// ---------------------------------------------------------------------------

/**
 * Narrow a value to a plain object (arrays and `null` excluded).
 *
 * @param value - the candidate.
 * @returns the object, or `undefined` for anything else.
 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/**
 * Copy a record without one key.
 *
 * @param source - the record to copy.
 * @param key - the key to drop.
 * @returns a new record, or the same object when the key was absent.
 */
function withoutKey<T>(source: Record<string, T>, key: string): Record<string, T> {
  if (!Object.hasOwn(source, key)) return source
  const copy = { ...source }
  delete copy[key]
  return copy
}

/**
 * Read a failure's code and message out of anything a Remote call may throw.
 *
 * @param error - the thrown value.
 * @returns the code (empty when the failure carries none) and the message.
 */
function reasonOf(error: unknown): { code: string; message: string } {
  const record = asRecord(error)
  const message = record !== undefined && typeof record.message === 'string' && record.message !== ''
    ? record.message
    : String(error)
  const code = record !== undefined && typeof record.code === 'string' ? record.code : ''
  return { code, message }
}

/**
 * Whether a refused write lost a revision race rather than being rejected.
 *
 * @param reason - the failure's code and message.
 * @returns whether re-reading and retrying once can succeed.
 */
function isConflict(reason: { code: string; message: string }): boolean {
  return reason.code === 'settings/conflict'
    || reason.code === 'settings-conflict'
    || /settings?[-_/]?conflict/i.test(reason.message)
}

/**
 * Unwrap a Remote answer, throwing the envelope's error.
 *
 * The generated namespaces answer with an `ok`/`value` envelope; a bare value is
 * accepted too so a caller that mocked the namespace with the documented value
 * shape still works.
 *
 * @param answer - the Remote answer.
 * @returns the value.
 */
function unwrap<T>(answer: RemoteAnswer<T>): T {
  const record = asRecord(answer)
  if (record === undefined || typeof record.ok !== 'boolean') return answer as T
  if (record.ok) return record.value as T
  const failure = asRecord(record.error)
  const message = failure !== undefined && typeof failure.message === 'string'
    ? failure.message
    : 'settings rejected the call'
  const code = failure !== undefined && typeof failure.code === 'string' ? failure.code : ''
  throw Object.assign(new Error(message), { code })
}

/**
 * Read the object fields of a serialized Schemastery schema.
 *
 * `schema.toJSON()` is a reference envelope (`{ uid, refs }`) whose object nodes
 * keep their children as uids; a plain `{ dict }` or `{ properties }` node is
 * accepted as well, because a normalized view would look like that.
 *
 * @param schema - the serialized schema.
 * @returns the field name → field schema map, or `undefined` when it has none.
 */
function schemaFields(schema: unknown): Record<string, FieldSchema> | undefined {
  const envelope = asRecord(schema)
  if (envelope === undefined) return undefined
  const refs = asRecord(envelope.refs)
  const root = refs !== undefined && typeof envelope.uid === 'number'
    ? asRecord(refs[String(envelope.uid)])
    : envelope
  if (root === undefined) return undefined
  const dict = asRecord(root.dict) ?? asRecord(root.properties)
  if (dict === undefined) return undefined
  const fields: Record<string, FieldSchema> = {}
  for (const [name, node] of Object.entries(dict)) {
    const resolved = typeof node === 'string' && refs !== undefined ? asRecord(refs[node]) : asRecord(node)
    const meta = asRecord(resolved?.meta) ?? {}
    fields[name] = meta.default === undefined ? {} : { default: meta.default }
  }
  return fields
}

// ---------------------------------------------------------------------------
// Connectors
// ---------------------------------------------------------------------------

/** What the panel knows about the Feishu connector before the schema check. */
type FeishuState =
  | 'loading'
  | 'no-connectors'
  | 'not-installed'
  | 'checking'
  | 'connected'
  | 'disconnected'

/** The state the row renders, including a plugin version that cannot store the fields. */
type FeishuUiState = FeishuState | 'unsupported'

/** The connector snapshot the panel publishes. */
interface FeishuSnapshot {
  readonly state: FeishuState
  /** The account entry the last frame listed, kept for its localized name. */
  readonly account: ConnectorAccountEntry | null
}

/** Patterns that name the signed-in user in an account's own copy. */
const SIGNED_IN_AS: readonly RegExp[] = [
  /(?:已登录为|已登入为|登录为)\s*([^。.\n]+)/,
  /signed in as\s+([^。.\n]+)/i,
]

/**
 * Pick one localized string in the panel's language.
 *
 * The connector registry sends `LocalizedText`, which is either one string or a
 * table keyed by language with `en` always present.
 *
 * @param value - the localized value.
 * @param locale - the panel's language.
 * @returns the string to show, or `undefined` when the value carries none.
 */
function localizedText(value: unknown, locale: Locale): string | undefined {
  if (typeof value === 'string') return value
  const record = asRecord(value)
  if (record === undefined) return undefined
  const exact = record[locale]
  if (typeof exact === 'string') return exact
  return typeof record.en === 'string' ? record.en : undefined
}

/**
 * Recover the signed-in user's name from an account entry.
 *
 * The Feishu account reports it inside its own detail line ("已登录为 X" /
 * "Signed in as X"); a connector that puts it in the status line works too.
 * Nothing is guessed: an entry without the phrase returns `null`, and the row
 * falls back to a generic "signed-in account".
 *
 * @param entry - the account entry, or `null` before one is listed.
 * @param locale - the panel's language.
 * @returns the name, or `null` when the copy does not carry one.
 */
function feishuNameOf(entry: ConnectorAccountEntry | null, locale: Locale): string | null {
  if (entry === null) return null
  const display = entry.display
  const copy = entry.copy
  const candidates: readonly unknown[] = [
    display?.status,
    display?.detail,
    copy?.title,
    copy?.hint,
  ]
  for (const candidate of candidates) {
    const line = localizedText(candidate, locale)
    if (line === undefined) continue
    for (const pattern of SIGNED_IN_AS) {
      const match = pattern.exec(line)
      const name = match?.[1]?.trim()
      if (name !== undefined && name !== '') return name
    }
  }
  return null
}

/**
 * The line under the Feishu row that explains why its switch cannot move.
 *
 * @param state - the resolved row state.
 * @param text - the panel's copy.
 * @returns the hint, or `null` while the answer is still pending or usable.
 */
function feishuHint(state: FeishuUiState, text: UiCopy): string | null {
  switch (state) {
    case 'no-connectors': return text.feishuNoConnectors
    case 'not-installed': return text.feishuNotInstalled
    case 'checking': return text.feishuChecking
    case 'disconnected': return text.feishuDisconnected
    case 'unsupported': return text.feishuUnsupported
    default: return null
  }
}

// ---------------------------------------------------------------------------
// Presence
// ---------------------------------------------------------------------------

/** What the page believes about the user, re-read on every beat. */
interface PresenceSnapshot {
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
interface PresenceStore {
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
interface PresenceOptions {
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
function createPresenceStore(options: PresenceOptions): PresenceStore {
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

// ---------------------------------------------------------------------------
// Panel state
// ---------------------------------------------------------------------------

/** How far the panel got with the settings service. */
type PanelStatus = 'loading' | 'ready' | 'unavailable'

/** Everything the Component renders, as one uSES-safe snapshot. */
interface PanelSnapshot {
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
interface Panel {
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
interface SliderSpec {
  readonly field: string
  readonly unit: 'seconds' | 'percent'
  readonly min: number
  readonly max: number
  readonly step: number
}

/** The three sliders, in the order the Settings section shows them. */
const SLIDERS: readonly SliderSpec[] = [
  { field: 'activityHoldMs', unit: 'seconds', min: 3, max: 600, step: 1 },
  { field: 'presenceWindowMs', unit: 'seconds', min: 1, max: 10, step: 0.5 },
  { field: 'volume', unit: 'percent', min: 0, max: 100, step: 1 },
]

/** What a field shows before the Host has said anything about it. */
const FALLBACKS: Readonly<Record<string, unknown>> = {
  language: 'auto',
  activityHoldMs: 6000,
  presenceWindowMs: 1500,
  soundEnabled: true,
  volume: 0.85,
  notifyOnCompleted: true,
  notifyOnError: true,
  notifyOnAttention: true,
  notifyOnAborted: false,
  respectDnd: true,
  suppressWhileChildrenRun: true,
  debugPresence: false,
  feishuSend: false,
  feishuTarget: '',
}

/** The switches the Notifications section renders, top to bottom. */
const NOTIFICATION_FIELDS: readonly string[] = [
  'notifyOnCompleted',
  'notifyOnError',
  'notifyOnAttention',
  'notifyOnAborted',
  'respectDnd',
  'suppressWhileChildrenRun',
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
function uiFromStored(spec: SliderSpec, stored: number): number {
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
function storedFromUi(spec: SliderSpec, value: number): number {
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
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/**
 * Format a slider reading without trailing zeroes.
 *
 * @param value - the display value.
 * @returns the number as text (`45`, `1.5`).
 */
function formatAmount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

/**
 * Build the panel state: the settings namespace, its values, and the write path.
 *
 * @param ctx - the client context carrying the Remote namespaces.
 * @param config - the plugin's browser-synced config, read for live values.
 * @param presence - the heartbeat state this panel publishes alongside.
 * @returns the panel.
 */
function createPanel(ctx: ClientContext, config: ClientConfig | undefined, presence: PresenceStore): Panel {
  const listeners = new Set<() => void>()
  /** Whether anything has asked for the settings namespace yet. */
  let settingsStarted = false
  /** Whether the connector probe has run since the last `end()`. */
  let connectorProbed = false
  /** Stop function of the live account-stream subscription, if any. */
  let connectorRun: (() => void) | null = null
  let state: PanelSnapshot = {
    status: 'loading',
    error: null,
    writable: true,
    ns: null,
    revision: 0,
    fields: null,
    value: {},
    pending: {},
    drag: {},
    errors: {},
    typed: {},
    connectors: { state: 'loading', account: null },
    presence: presence.getSnapshot(),
  }

  /**
   * Publish a partial state.
   *
   * @param patch - the fields to replace.
   */
  function set(patch: Partial<PanelSnapshot>): void {
    state = { ...state, ...patch }
    for (const listener of [...listeners]) listener()
  }

  /**
   * Read one field of the browser-synced config.
   *
   * A volatile field arrives as a reference; a plain value is accepted too, so a
   * client that receives detached values still shows them.
   *
   * @param field - the config field name.
   * @returns the value, or `undefined` when the Host sends none.
   */
  function configValue(field: string): unknown {
    const holder = config as Record<string, unknown> | undefined
    const candidate = holder === undefined ? undefined : holder[field]
    const record = asRecord(candidate)
    if (record !== undefined) {
      const read = record.get
      return typeof read === 'function' ? (read as () => unknown)() : undefined
    }
    return candidate
  }

  /**
   * Pick this plugin's namespace out of a describe answer.
   *
   * @param answer - the unwrapped describe value.
   * @returns the namespace whose volatile form carries the plugin's fields.
   */
  function pickNamespace(answer: DescribeValue): NamespaceView | undefined {
    const rows = Array.isArray(answer.namespaces) ? answer.namespaces : []
    const byFields = rows.find((row) => {
      const fields = schemaFields(row.schema)
      return fields !== undefined && Object.hasOwn(fields, DEBUG_FIELD) && Object.hasOwn(fields, 'activityHoldMs')
    })
    if (byFields !== undefined) return byFields
    return rows.find(row => typeof row.ns === 'string' && row.ns.endsWith(PACKAGE))
  }

  /**
   * Read the namespace list and adopt this plugin's entry.
   *
   * @param quiet - keep the current state visible while re-reading, which is
   * what a conflict retry does: flipping every control to disabled for the
   * length of a Remote round trip would read as a failure.
   * @returns once the read settled.
   */
  async function load(quiet = false): Promise<void> {
    if (!quiet) set({ status: 'loading', error: null })
    const settings = settingsRemoteOf(ctx)
    if (settings === undefined) {
      set({ status: 'unavailable', ns: null, fields: null, error: null })
      return
    }
    try {
      const answer = unwrap<DescribeValue>(await settings.describe() as RemoteAnswer<DescribeValue>)
      const row = pickNamespace(answer)
      if (row === undefined || typeof row.ns !== 'string') {
        set({ status: 'unavailable', ns: null, fields: null, error: null })
        return
      }
      set({
        status: 'ready',
        ns: row.ns,
        revision: typeof row.revision === 'number' ? row.revision : 0,
        fields: schemaFields(row.schema) ?? {},
        value: asRecord(row.value) ?? {},
        writable: answer.writable !== false,
        error: null,
      })
    } catch (error) {
      set({ status: 'unavailable', ns: null, fields: null, error: reasonOf(error).message })
    }
  }

  /**
   * Adopt a namespace view a write answered with.
   *
   * @param view - the namespace view.
   * @param field - the field just written.
   * @param value - the value just written.
   */
  function confirm(view: NamespaceView, field: string, value: unknown): void {
    set({
      revision: typeof view.revision === 'number' ? view.revision : state.revision + 1,
      value: { ...state.value, ...(asRecord(view.value) ?? {}), [field]: value },
      pending: withoutKey(state.pending, field),
      drag: withoutKey(state.drag, field),
      errors: withoutKey(state.errors, field),
    })
  }

  /**
   * Publish a refused write under its own row.
   *
   * @param field - the field that failed.
   * @param reason - the failure's message.
   */
  function reject(field: string, reason: { message: string }): void {
    set({
      pending: withoutKey(state.pending, field),
      drag: withoutKey(state.drag, field),
      errors: { ...state.errors, [field]: reason.message },
    })
  }

  /**
   * Write one field, optimistically, and re-read once on a lost revision race.
   *
   * @param field - the config field.
   * @param value - the value to store.
   * @returns once the write settled.
   */
  async function write(field: string, value: unknown): Promise<void> {
    const settings = settingsRemoteOf(ctx)
    let ns = state.ns
    if (settings === undefined || ns === null || state.status !== 'ready' || !state.writable) return
    set({
      pending: { ...state.pending, [field]: value },
      errors: withoutKey(state.errors, field),
    })
    let revision = state.revision
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const answer = await settings.update(ns, { [field]: value }, revision)
        confirm(unwrap<NamespaceView>(answer as RemoteAnswer<NamespaceView>), field, value)
        return
      } catch (error) {
        const reason = reasonOf(error)
        if (attempt === 0 && isConflict(reason)) {
          // Someone else wrote first: take the new revision and try exactly once more.
          await load(true)
          if (state.status !== 'ready' || state.ns === null) {
            reject(field, reason)
            return
          }
          ns = state.ns
          revision = state.revision
          continue
        }
        reject(field, reason)
        return
      }
    }
  }

  /**
   * Adopt one published account snapshot.
   *
   * @param view - the frame the Host pushed.
   */
  function adoptAccounts(view: ConnectorAccountsView): void {
    const rows = Array.isArray(view.accounts) ? view.accounts : []
    const entry = rows.find((candidate) => {
      const record = asRecord(candidate)
      if (record === undefined) return false
      const packageName = typeof record.packageName === 'string' ? record.packageName : ''
      const key = typeof record.key === 'string' ? record.key : ''
      return packageName === FEISHU_PACKAGE || key.toLowerCase().includes('feishu')
    })
    if (entry === undefined) {
      set({ connectors: { state: 'not-installed', account: null } })
      return
    }
    const display = asRecord(entry.display) ?? {}
    const phase = typeof display.phase === 'string' ? display.phase : ''
    const next: FeishuState = phase === 'connected'
      ? 'connected'
      : phase === 'checking' || phase === 'connecting' ? 'checking' : 'disconnected'
    set({ connectors: { state: next, account: entry } })
  }

  /** Stop the live account subscription; safe to call more than once. */
  function stopConnectors(): void {
    const stop = connectorRun
    connectorRun = null
    if (stop !== null) stop()
  }

  /**
   * Follow the connector accounts once, from the section's first mount.
   *
   * The stream is consumed with `for await` and one `AbortController`: a frame
   * updates the row at once, a failure or a silent stream falls back to
   * "disconnected" without throwing, and unmounting aborts the subscription.
   * A later mount probes again, which is the retry path after a failure.
   */
  function startConnectors(): void {
    connectorProbed = true
    const remote = connectorAccountsRemoteOf(ctx)
    if (remote === undefined) {
      set({ connectors: { state: 'no-connectors', account: null } })
      return
    }
    if (typeof remote.watch !== 'function') {
      set({ connectors: { state: 'disconnected', account: null } })
      return
    }
    set({ connectors: { state: 'checking', account: null } })
    const controller = new AbortController()
    let stopped = false
    let firstFrame = false
    let timedOut = false
    const timer = setTimeout(() => {
      if (stopped || firstFrame) return
      // A stream that never answers cannot gate the switch forever: read it as
      // disconnected and let the next mount try again.
      timedOut = true
      set({ connectors: { state: 'disconnected', account: null } })
      controller.abort()
    }, CONNECTOR_FIRST_FRAME_MS)
    const stop = (): void => {
      if (stopped) return
      stopped = true
      clearTimeout(timer)
      controller.abort()
    }
    connectorRun = stop
    void (async () => {
      try {
        for await (const view of remote.watch(controller.signal)) {
          if (stopped) break
          firstFrame = true
          clearTimeout(timer)
          adoptAccounts(view)
        }
        if (!stopped && !timedOut) set({ connectors: { state: 'disconnected', account: null } })
      } catch {
        // A lost carrier is the same answer as no account: disabled, retry later.
        if (!stopped && !timedOut) set({ connectors: { state: 'disconnected', account: null } })
      } finally {
        clearTimeout(timer)
        if (connectorRun === stop) connectorRun = null
      }
    })()
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    begin() {
      // The detail page is the only caller: booting a page the user never opens
      // must not serialize every plugin's live schema.
      if (!settingsStarted) {
        settingsStarted = true
        void load()
      }
      // The connector probe is per mount, not per activation: the row must not
      // touch the account stream until the user opens this plugin's page.
      if (!connectorProbed) startConnectors()
    },
    end() {
      connectorProbed = false
      stopConnectors()
    },
    load,
    write,
    drag(field, value) {
      if (!Number.isFinite(value)) return
      set({ drag: { ...state.drag, [field]: value } })
    },
    async commit(field) {
      const spec = SLIDERS.find(entry => entry.field === field)
      const position = state.drag[field]
      if (spec === undefined || position === undefined) return
      await write(field, storedFromUi(spec, position))
    },
    type(field, value) {
      set({ typed: { ...state.typed, [field]: value } })
    },
    typedOf: field => state.typed[field],
    async commitText(field) {
      if (!Object.hasOwn(state.typed, field)) return
      const value = state.typed[field]
      set({ typed: withoutKey(state.typed, field) })
      await write(field, value)
    },
    display(field) {
      if (Object.hasOwn(state.pending, field)) return state.pending[field]
      const live = configValue(field)
      if (live !== undefined) return live
      if (state.value[field] !== undefined) return state.value[field]
      const fieldSchema = state.fields === null ? undefined : state.fields[field]
      if (fieldSchema !== undefined && fieldSchema.default !== undefined) return fieldSchema.default
      return FALLBACKS[field]
    },
    dragOf: field => state.drag[field],
    syncPresence() {
      set({ presence: presence.getSnapshot() })
    },
    bump() {
      set({})
    },
    dispose() {
      listeners.clear()
      connectorProbed = false
      stopConnectors()
    },
  }
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

/**
 * Inline styles, on the documented `--dsw-*` alias tokens only.
 *
 * The three sections this Component returns are children of the detail page's
 * own section column (32px apart), so each one only owns its inner spacing.
 * Every colour is a theme alias, so light and dark both resolve without a
 * second palette here.
 */
const STYLES: Record<string, Record<string, string | number>> = {
  section: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 },
  title: { margin: 0, fontSize: 14, lineHeight: '20px', fontWeight: 500, color: 'var(--dsw-alias-label-primary)' },
  row: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 16,
    padding: '12px 0',
    borderBottom: '0.5px solid var(--dsw-alias-border-l2)',
  },
  rowLast: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 16,
    padding: '12px 0',
  },
  rowText: { display: 'flex', flex: '1 1 220px', minWidth: 0, flexDirection: 'column', gap: 2 },
  rowLabel: { fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-primary)' },
  rowDescription: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
  rowHint: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
  rowError: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)' },
  control: { display: 'flex', flex: '0 1 260px', alignItems: 'center', justifyContent: 'flex-end', gap: 8, minWidth: 160 },
  slider: { flex: 1, minWidth: 120, accentColor: 'var(--dsw-alias-brand-primary)' },
  input: {
    boxSizing: 'border-box',
    flex: 1,
    minWidth: 140,
    height: 28,
    padding: '0 8px',
    border: '0.5px solid var(--dsw-alias-border-l2)',
    borderRadius: 6,
    background: 'var(--dsw-alias-bg-layer-2)',
    color: 'var(--dsw-alias-label-primary)',
    font: 'inherit',
    fontSize: 12,
    lineHeight: '20px',
  },
  readout: {
    flex: '0 0 auto',
    minWidth: 48,
    textAlign: 'right',
    fontSize: 12,
    lineHeight: '18px',
    fontVariantNumeric: 'tabular-nums',
    color: 'var(--dsw-alias-label-secondary)',
  },
  iconButton: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    flex: '0 0 auto',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    padding: 0,
    border: '0.5px solid var(--dsw-alias-border-l2)',
    borderRadius: 6,
    background: 'transparent',
    color: 'var(--dsw-alias-label-secondary)',
    cursor: 'pointer',
  },
  iconButtonOn: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    flex: '0 0 auto',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    padding: 0,
    border: '0.5px solid var(--dsw-alias-border-l2)',
    borderRadius: 6,
    background: 'transparent',
    color: 'var(--dsw-alias-label-primary)',
    cursor: 'pointer',
  },
  switchTrack: {
    boxSizing: 'border-box',
    position: 'relative',
    flex: '0 0 auto',
    width: 36,
    height: 20,
    padding: 2,
    border: 0,
    borderRadius: 999,
    background: 'var(--dsw-alias-border-l3)',
    cursor: 'pointer',
  },
  switchTrackOn: {
    boxSizing: 'border-box',
    position: 'relative',
    flex: '0 0 auto',
    width: 36,
    height: 20,
    padding: 2,
    border: 0,
    borderRadius: 999,
    background: 'var(--dsw-alias-brand-primary)',
    cursor: 'pointer',
  },
  switchThumb: {
    display: 'block',
    width: 16,
    height: 16,
    borderRadius: '50%',
    background: 'var(--dsw-alias-label-primary-foreground)',
    transition: 'transform 120ms ease',
  },
  switchThumbOn: {
    display: 'block',
    width: 16,
    height: 16,
    borderRadius: '50%',
    background: 'var(--dsw-alias-label-primary-foreground)',
    transition: 'transform 120ms ease',
    transform: 'translateX(16px)',
  },
  disabled: { opacity: 0.5, cursor: 'default' },
  segments: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    flex: '0 0 auto',
    gap: 2,
    padding: 2,
    borderRadius: 999,
    background: 'var(--dsw-alias-bg-layer-2)',
  },
  segment: {
    boxSizing: 'border-box',
    height: 24,
    padding: '0 12px',
    border: 0,
    borderRadius: 999,
    background: 'transparent',
    color: 'var(--dsw-alias-label-secondary)',
    font: 'inherit',
    fontSize: 12,
    lineHeight: '20px',
    cursor: 'pointer',
  },
  segmentOn: {
    boxSizing: 'border-box',
    height: 24,
    padding: '0 12px',
    border: 0,
    borderRadius: 999,
    background: 'var(--dsw-alias-brand-primary)',
    color: 'var(--dsw-alias-label-primary-foreground)',
    font: 'inherit',
    fontSize: 12,
    lineHeight: '20px',
    fontWeight: 500,
    cursor: 'pointer',
  },
  notice: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', paddingTop: 8 },
  presence: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    marginTop: 8,
    padding: '10px 12px',
    borderRadius: 8,
    border: '0.5px solid var(--dsw-alias-border-l2)',
    background: 'var(--dsw-alias-bg-layer-2)',
  },
  presenceLine: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  presenceState: { fontSize: 13, lineHeight: '20px', fontWeight: 500 },
  presenceDetail: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
  presenceNote: { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
}

/** The eye the Developer section shows while the heartbeat is reporting. */
const EYE_PATH = 'M1.5 12S5.5 5.5 12 5.5 22.5 12 22.5 12 18.5 18.5 12 18.5 1.5 12 1.5 12z'

/**
 * Turn a stored value into a boolean for a switch.
 *
 * @param value - the stored value.
 * @returns the checked state.
 */
function asChecked(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return value === 'true' || value === 'on' || value === '1'
  return value === 1
}

/**
 * Turn a stored value into a number for a slider.
 *
 * @param value - the stored value.
 * @param fallback - the number to use when the value is not one.
 * @returns the number.
 */
function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

window.__ModuleLoader__.load({
  id: 'dsh-attentive',
  factory(require: (specifier: string) => unknown) {
    const React = require('react') as ClientReact
    const h = React.createElement

    return {
      inject: ['remote', 'remote.sessionStatus', 'sessions', 'slots', 'locale'],

      apply(ctx: ClientContext, config?: ClientConfig): void {
        /**
         * Id of the Session the main view retains, if any.
         *
         * @returns the Session id, or `undefined` when the main view holds none.
         */
        const mainViewSessionId = (): string | number | undefined => {
          const byId = ctx.sessions.list.getSnapshot()?.byId
          if (byId === undefined || byId === null) return undefined
          for (const row of Object.values(byId)) {
            if ((row.retainedBy?.mainView ?? 0) > 0) return row.id
          }
          return undefined
        }

        // Every beat that counts as watching reports the main-view Session as
        // read; the Host clamps the turn and never clears a manual unread mark.
        const presence = createPresenceStore({
          holdMs: () => {
            const configured = config === undefined ? undefined : config.activityHoldMs
            const record = asRecord(configured)
            const read = record === undefined ? undefined : record.get
            const value = typeof read === 'function' ? (read as () => unknown)() : configured
            return asNumber(value, 6000)
          },
          report: () => {
            const id = mainViewSessionId()
            if (id === undefined) return
            ctx.remote.sessionStatus
              .mark(id, { type: 'acknowledge', throughTurn: 2147483647 })
              .catch(() => {})
          },
        })

        const panel = createPanel(ctx, config, presence)

        /**
         * The language the panel renders in right now.
         *
         * @returns the resolved UI language.
         */
        const uiLocale = (): Locale => {
          const snapshot = ctx.locale.getLocale()
          const forced = panel.display('language')
          return resolveLocale({
            override: typeof forced === 'string' ? forced : undefined,
            preference: snapshot?.active,
          })
        }

        // ---- the heartbeat ------------------------------------------------

        type Listener = readonly [
          target: EventTarget,
          type: string,
          listener: EventListener,
          options?: AddEventListenerOptions,
        ]
        ctx.effect(() => {
          const touch = () => { presence.touch() }
          const wake = () => { presence.wake() }
          const listeners: readonly Listener[] = [
            [window, 'pointermove', touch, { passive: true }],
            [window, 'pointerdown', touch, { passive: true }],
            [window, 'wheel', touch, { passive: true }],
            [window, 'keydown', touch, { passive: true }],
            [window, 'touchstart', touch, { passive: true }],
            [window, 'scroll', touch, { passive: true, capture: true }],
            [window, 'focus', wake],
            [document, 'visibilitychange', wake],
          ]
          for (const [target, type, listener, options] of listeners) {
            target.addEventListener(type, listener, options)
          }

          const timer = setInterval(() => { presence.beat() }, BEAT_MS)
          return () => {
            clearInterval(timer)
            for (const [target, type, listener, options] of listeners) {
              target.removeEventListener(type, listener, options)
            }
            presence.dispose()
          }
        }, 'dsh-attentive presence heartbeat')

        // ---- the panel's subscriptions ------------------------------------

        ctx.effect(() => {
          const disposers: Array<() => void> = [
            presence.subscribe(() => { panel.syncPresence() }),
            ctx.locale.subscribe(() => { panel.bump() }),
          ]
          // Every synced field can be written from the panel, and a write comes
          // back as a pushed value: follow them all rather than a fixed list.
          const holder = config as Record<string, unknown> | undefined
          for (const field of holder === undefined ? [] : Object.keys(holder)) {
            const record = asRecord(holder?.[field])
            const subscribe = record === undefined ? undefined : record.subscribe
            if (typeof subscribe === 'function') {
              disposers.push((subscribe as (listener: () => void) => () => void)(() => { panel.bump() }))
            }
          }
          return () => {
            for (const dispose of disposers) dispose()
            panel.dispose()
          }
        }, 'dsh-attentive settings panel')

        // ---- the components -----------------------------------------------

        /**
         * One range input that publishes its position while dragged and writes
         * only when the native `change` event says the pointer was released.
         *
         * The native event is attached through a ref on purpose: React routes a
         * range input's `onChange` to the `input` stream, which would write on
         * every pixel of the drag.
         */
        function Slider(props: {
          field: string
          label: string
          min: number
          max: number
          step: number
          value: number
          disabled: boolean
        }): unknown {
          const node = React.useRef<HTMLElement | null>(null)
          React.useEffect(() => {
            const element = node.current
            if (element === null) return undefined
            const commit = () => { void panel.commit(props.field) }
            element.addEventListener('change', commit)
            return () => { element.removeEventListener('change', commit) }
          }, [props.field])
          return h('input', {
            ref: node,
            type: 'range',
            min: props.min,
            max: props.max,
            step: props.step,
            value: props.value,
            disabled: props.disabled,
            'aria-label': props.label,
            'data-notify-field': props.field,
            style: props.disabled ? { ...STYLES.slider, ...STYLES.disabled } : STYLES.slider,
            // Both streams only move the draft; the native `change` listener above
            // is the one writer, on release. React asks for the second handler so
            // the input is not mistaken for a read-only field.
            onInput: (event: { target: { value: string } }) => {
              panel.drag(props.field, Number(event.target.value))
            },
            onChange: (event: { target: { value: string } }) => {
              panel.drag(props.field, Number(event.target.value))
            },
          })
        }

        /**
         * The panel itself: four sections under the detail page's own content.
         *
         * Rendered for this bundle's page (and this bundle's row page) and for
         * nothing else; another plugin's page gets `null`.
         */
        function Section(props: SectionProps): unknown {
          const state = React.useSyncExternalStore(panel.subscribe, panel.getSnapshot) as PanelSnapshot
          const subject = props.subject
          const ours = subject !== undefined && subject.pkg !== undefined && subject.pkg.name === PACKAGE
          React.useEffect(() => {
            if (!ours) return undefined
            panel.begin()
            // The account stream belongs to this mount: leaving the page releases
            // it, and the next mount probes again, which is the retry after a
            // failed or silent stream.
            return () => { panel.end() }
          }, [ours])
          if (!ours) return null
          const locale = uiLocale()
          const text = uiText(locale)

          /** Whether the profile declares this field writable right now. */
          const enabled = (field: string): boolean =>
            state.status === 'ready'
            && state.writable
            && state.fields !== null
            && Object.hasOwn(state.fields, field)

          /** The failure line under one row, or null. */
          const failure = (field: string): string | null => {
            const reason = state.errors[field]
            return reason === undefined ? null : format(text.writeFailed, { reason })
          }

          const switchControl = (
            field: string,
            label: string,
            options: { writable?: boolean; title?: string } = {},
          ): unknown => {
            const checked = asChecked(panel.display(field))
            const writable = options.writable ?? enabled(field)
            return h('button', {
              type: 'button',
              role: 'switch',
              'aria-checked': checked,
              'aria-label': label,
              title: writable ? undefined : options.title ?? text.notWritable,
              disabled: !writable,
              'data-notify-field': field,
              style: {
                ...(checked ? STYLES.switchTrackOn : STYLES.switchTrack),
                ...(writable ? {} : STYLES.disabled),
              },
              onClick: () => {
                // A disabled switch stays inert even when a caller invokes the
                // handler directly: the connector phase is decided here, not by
                // the Host refusing the write.
                if (!writable) return
                void panel.write(field, !checked)
              },
            }, h('span', {
              'aria-hidden': true,
              style: checked ? STYLES.switchThumbOn : STYLES.switchThumb,
            }))
          }

          const row = (
            field: string,
            label: string,
            description: unknown,
            control: unknown,
            last: boolean,
          ): unknown => {
            const error = failure(field)
            return h('div', {
              key: `row:${field}`,
              'data-notify-row': field,
              style: last ? STYLES.rowLast : STYLES.row,
            },
            h('div', { style: STYLES.rowText },
              h('span', { style: STYLES.rowLabel }, label),
              typeof description === 'string'
                ? h('span', { style: STYLES.rowDescription }, description)
                : description ?? null,
              error === null ? null : h('span', { style: STYLES.rowError }, error)),
            control)
          }

          const switchRow = (field: string, label: string, last: boolean): unknown =>
            row(field, label, null, switchControl(field, label), last)

          const sliderRow = (spec: SliderSpec, label: string, description: string, last: boolean): unknown => {
            const dragging = panel.dragOf(spec.field)
            const position = dragging ?? uiFromStored(spec, asNumber(panel.display(spec.field), 0))
            const readout = spec.unit === 'percent'
              ? format(text.percent, { amount: formatAmount(position) })
              : format(text.seconds, { amount: formatAmount(position) })
            return row(spec.field, label, description, h('div', { style: STYLES.control },
              h(Slider, {
                key: `slider:${spec.field}`,
                field: spec.field,
                label,
                min: spec.min,
                max: Math.max(spec.max, position),
                step: spec.step,
                value: position,
                disabled: !enabled(spec.field),
              }),
              h('span', { style: STYLES.readout }, readout)), last)
          }

          // The volume row carries a second control on its right: a speaker
          // button that mutes every cue without losing the chosen level. While
          // muted the slider is disabled, so the level cannot be changed by
          // accident.
          const soundOn = asChecked(panel.display('soundEnabled'))
          const soundWritable = enabled('soundEnabled')
          const speakerWaves = soundOn
            ? [
              h('path', {
                key: 'wave-1',
                d: 'M15.2 9.3a4 4 0 0 1 0 5.4',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.6,
                strokeLinecap: 'round',
              }),
              h('path', {
                key: 'wave-2',
                d: 'M17.7 6.8a7.6 7.6 0 0 1 0 10.4',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.6,
                strokeLinecap: 'round',
              }),
            ]
            : h('path', {
              key: 'slash',
              d: 'M4.5 4.5l15 15',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.8,
              strokeLinecap: 'round',
            })
          const soundIcon = h('svg', {
            viewBox: '0 0 24 24',
            width: 16,
            height: 16,
            'aria-hidden': true,
            style: { display: 'block' },
          },
          h('path', {
            d: 'M4 9.5h3.2L12 5.7v12.6L7.2 14.5H4z',
            fill: 'currentColor',
          }),
          speakerWaves)
          const soundButton = h('button', {
            key: 'sound',
            type: 'button',
            'aria-pressed': soundOn,
            'aria-label': text.soundLabel,
            title: soundWritable
              ? (soundOn ? text.muteSound : text.unmuteSound)
              : text.notWritable,
            'data-notify-field': 'soundEnabled',
            disabled: !soundWritable,
            style: {
              ...(soundOn ? STYLES.iconButtonOn : STYLES.iconButton),
              ...(soundWritable ? {} : STYLES.disabled),
            },
            onClick: () => {
              if (!soundWritable) return
              void panel.write('soundEnabled', !soundOn)
            },
          }, soundIcon)

          const volumeSpec = SLIDERS[2]
          const volumePosition = panel.dragOf('volume')
            ?? uiFromStored(volumeSpec, asNumber(panel.display('volume'), 0))
          const volumeRow = row('volume', text.volumeLabel, text.volumeDescription, h('div', { style: STYLES.control },
            h(Slider, {
              key: 'slider:volume',
              field: 'volume',
              label: text.volumeLabel,
              min: volumeSpec.min,
              max: Math.max(volumeSpec.max, volumePosition),
              step: volumeSpec.step,
              value: volumePosition,
              disabled: !enabled('volume') || !soundOn,
            }),
            h('span', { style: STYLES.readout }, format(text.percent, { amount: formatAmount(volumePosition) })),
            soundButton), true)

          // The schema decides whether this plugin version can store the two
          // fields at all; only then does the account's phase decide whether the
          // switch may move.
          const connectorSchemaGap = state.status === 'ready'
            && (state.fields === null
              || !Object.hasOwn(state.fields, FEISHU_SEND)
              || !Object.hasOwn(state.fields, FEISHU_TARGET))
          const connectorState: FeishuUiState = connectorSchemaGap ? 'unsupported' : state.connectors.state
          const connectorUsable = !connectorSchemaGap
            && enabled(FEISHU_SEND)
            && enabled(FEISHU_TARGET)
            && state.connectors.state === 'connected'
          const connectorHint = feishuHint(connectorState, text)
          const receiverVisible = connectorUsable && asChecked(panel.display(FEISHU_SEND))
          const receiverName = feishuNameOf(state.connectors.account, locale) ?? text.receiverSelf
          const feishuDescription = connectorHint === null
            ? text.feishuDescription
            : [
              h('span', { key: 'description', style: STYLES.rowDescription }, text.feishuDescription),
              h('span', { key: 'hint', style: STYLES.rowHint }, connectorHint),
            ]
          const feishuRow = row(
            FEISHU_SEND,
            text.feishuLabel,
            feishuDescription,
            switchControl(FEISHU_SEND, text.feishuLabel, {
              writable: connectorUsable,
              title: connectorHint ?? text.notWritable,
            }),
            !receiverVisible,
          )
          const receiverValue = panel.typedOf(FEISHU_TARGET) ?? String(panel.display(FEISHU_TARGET) ?? '')
          const receiverError = failure(FEISHU_TARGET)
          const receiverRow = h('div', {
            key: `row:${FEISHU_TARGET}`,
            'data-notify-row': FEISHU_TARGET,
            style: STYLES.rowLast,
          },
          h('div', { style: STYLES.rowText },
            h('span', { style: STYLES.rowLabel }, text.receiverLabel),
            receiverError === null ? null : h('span', { style: STYLES.rowError }, receiverError)),
          h('div', { style: STYLES.control },
            h('input', {
              type: 'text',
              value: receiverValue,
              placeholder: format(text.receiverPlaceholder, { name: receiverName }),
              'aria-label': text.receiverLabel,
              'data-notify-field': FEISHU_TARGET,
              disabled: !enabled(FEISHU_TARGET),
              style: enabled(FEISHU_TARGET) ? STYLES.input : { ...STYLES.input, ...STYLES.disabled },
              // Typing only moves the draft; blur or Enter is the one writer.
              onChange: (event: { target?: { value?: unknown } }) => {
                panel.type(FEISHU_TARGET, String(event?.target?.value ?? ''))
              },
              onBlur: () => { void panel.commitText(FEISHU_TARGET) },
              onKeyDown: (event: { key?: string }) => {
                if (event?.key === 'Enter') void panel.commitText(FEISHU_TARGET)
              },
            })))

          const languageValue = String(panel.display('language') ?? 'auto')
          const languageControl = h('div', {
            role: 'radiogroup',
            'aria-label': text.languageLabel,
            'data-notify-field': 'language',
            style: enabled('language') ? STYLES.segments : { ...STYLES.segments, ...STYLES.disabled },
          }, ([
            ['auto', text.languageAuto],
            ['zh', '中文'],
            ['en', 'English'],
          ] as const).map(([choice, label]) => h('button', {
            key: `language:${choice}`,
            type: 'button',
            role: 'radio',
            'aria-checked': languageValue === choice,
            'data-notify-choice': choice,
            disabled: !enabled('language'),
            style: languageValue === choice ? STYLES.segmentOn : STYLES.segment,
            onClick: () => { void panel.write('language', choice) },
          }, label)))

          const settingsSection = h('section', {
            key: 'settings',
            'data-notify-section': 'settings',
            style: STYLES.section,
          },
          h('h4', { style: STYLES.title }, text.settingsTitle),
          row('language', text.languageLabel, text.languageDescription, languageControl, false),
          sliderRow(SLIDERS[0], text.activityHoldLabel, text.activityHoldDescription, false),
          sliderRow(SLIDERS[1], text.presenceWindowLabel, text.presenceWindowDescription, false),
          volumeRow)

          const connectorsSection = h('section', {
            key: 'connectors',
            'data-notify-section': 'connectors',
            style: STYLES.section,
          },
          h('h4', { style: STYLES.title }, text.connectorsTitle),
          feishuRow,
          receiverVisible ? receiverRow : null)

          const notificationsSection = h('section', {
            key: 'notifications',
            'data-notify-section': 'notifications',
            style: STYLES.section,
          },
          h('h4', { style: STYLES.title }, text.notificationsTitle),
          ...NOTIFICATION_FIELDS.map((field, index) => switchRow(
            field,
            text[field as keyof UiCopy] as string,
            index === NOTIFICATION_FIELDS.length - 1,
          )))

          const watching = state.presence.watching
          const seconds = Math.max(0, Math.floor((state.presence.now - state.presence.lastActivityAt) / 1000))
          const detail = watching
            ? format(text.watchingDetail, { seconds })
            : state.presence.visible && state.presence.focused
              ? format(text.idleDetail, { seconds })
              : text.hiddenDetail
          const stateColor = watching
            ? 'var(--dsw-alias-state-success-primary)'
            : 'var(--dsw-alias-state-idle-primary)'
          const indicator = h('div', {
            'data-notify-presence': watching ? 'watching' : 'away',
            style: STYLES.presence,
          },
          h('div', { style: STYLES.presenceLine },
            h('svg', {
              viewBox: '0 0 24 24',
              width: 16,
              height: 16,
              'aria-hidden': true,
              style: { display: 'block', flex: '0 0 auto', color: stateColor },
            },
            h('path', {
              d: EYE_PATH,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }),
            h('circle', {
              cx: 12,
              cy: 12,
              r: 3,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
            }),
            watching ? null : h('path', {
              d: 'M3 3l18 18',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
            })),
            h('span', { style: { ...STYLES.presenceState, color: stateColor } }, watching ? text.watching : text.away),
            h('span', { style: STYLES.presenceDetail }, detail)),
          h('div', { style: STYLES.presenceNote }, format(text.beatsDetail, { count: state.presence.beats })))

          const debugOn = asChecked(panel.display(DEBUG_FIELD))
          const developerRows: unknown[] = [
            row(
              DEBUG_FIELD,
              text.debugPresence,
              text.debugPresenceDescription,
              switchControl(DEBUG_FIELD, text.debugPresence),
              !debugOn,
            ),
          ]
          if (debugOn) developerRows.push(indicator)

          const developerSection = h('section', {
            key: 'developer',
            'data-notify-section': 'developer',
            style: STYLES.section,
          },
          h('h4', { style: STYLES.title }, text.developerTitle),
          ...developerRows)

          // No hint while the first read is in flight: a flash of "cannot change"
          // before the answer arrives would be a lie.
          const blocked = state.status === 'unavailable' || (state.status === 'ready' && !state.writable)
          const notice = blocked
            ? h('p', { role: 'status', 'data-notify-notice': 'unavailable', style: STYLES.notice }, text.unavailable)
            : null

          return notice === null
            ? [settingsSection, connectorsSection, notificationsSection, developerSection]
            : [notice, settingsSection, connectorsSection, notificationsSection, developerSection]
        }

        ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
          name: 'plugins.detail.section',
          id: 'dsh-attentive:settings',
          order: 40,
          label: () => uiText(uiLocale()).settingsTitle,
        }, Section))
      },

      /**
       * Pure pieces the browser-less unit tests drive directly: a static client
       * module has no exports, so this is the only way to reach them without
       * going through the rendered tree.
       */
      internals: { resolveLocale, createPresenceStore, UI_TEXT, uiText },
    }
  },
})
