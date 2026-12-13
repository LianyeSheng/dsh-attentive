/**
 * The DSH client services and React subset this bundle talks to.
 *
 * These are deliberately narrow structural types: the browser half receives
 * the real services through the module factory and only uses this surface.
 */

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/** One live Session row; only the main-view retention matters here. */
export interface ClientSessionRow {
  id: string | number
  retainedBy?: { mainView?: number }
}

/** `ctx.sessions`: the client store, read for the main-view Session. */
export interface ClientSessions {
  list: {
    getSnapshot(): { byId?: Record<string, ClientSessionRow> | null } | undefined
  }
}

/** `ctx.remote.sessionStatus`: the Host's read-position marks. */
export interface ClientSessionStatus {
  mark(id: string | number, payload: { type: string; throughTurn: number }): Promise<unknown>
}

/** One namespace of the settings describe answer, as far as this panel reads it. */
export interface NamespaceView {
  readonly ns?: string
  readonly revision?: number
  readonly schema?: unknown
  readonly value?: unknown
}

/** The `settings/describe` answer; `ok`/`error` envelopes are unwrapped earlier. */
export interface DescribeValue {
  readonly writable?: boolean
  readonly namespaces?: readonly NamespaceView[]
}

/** `ctx.remote.settings`: the only write path the browser half has. */
export interface ClientSettingsRemote {
  describe(): Promise<unknown>
  update(ns: string, patch: Record<string, unknown>, expectedRevision: number | undefined): Promise<unknown>
}

/** One localized string as the connector registry sends it. */
export type LocalizedTextValue = string | { readonly en: string; readonly [locale: string]: string }

/** The parts of one connector account entry this panel reads. */
export interface ConnectorAccountEntry {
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
export interface ConnectorAccountsView {
  readonly accounts?: readonly ConnectorAccountEntry[]
}

/** `ctx.remote.connectorAccounts`: only the account stream is needed here. */
export interface ClientConnectorAccountsRemote {
  watch(signal: AbortSignal): AsyncIterable<ConnectorAccountsView>
}

/** `ctx.remote`: the generated Remote namespaces this half calls. */
export interface ClientRemote {
  sessionStatus: ClientSessionStatus
  settings: ClientSettingsRemote
  /** Absent in a profile that mounts no connectors. */
  connectorAccounts?: ClientConnectorAccountsRemote
}

/** One registered `plugins.detail.section` registration, as far as this file passes it. */
export interface ClientSlotRegistry {
  inject(slot: string, callback: () => () => void): unknown
  register(options: {
    name: string
    id: string
    order: number
    label?: () => string
  }, component: (props: SectionProps) => unknown): () => void
}

/** `ctx.locale`: the DSH interface language. */
export interface ClientLocale {
  getLocale(): { active?: string } | undefined
  subscribe(listener: () => void): () => void
}

/** The minimal client context this plugin uses. */
export interface ClientContext {
  effect(effect: () => (() => void) | undefined | void, label?: string): unknown
  sessions: ClientSessions
  remote: ClientRemote
  slots: ClientSlotRegistry
  locale: ClientLocale
  /** Read an optional service; used for the Remote namespace the panel needs. */
  get?(name: string): unknown
}

/** The plugin's browser-synced Config: top-level volatile fields as references. */
export interface ClientConfig {
  readonly [field: string]: unknown
}

/** What the detail page says it is about. */
export interface ClientSubject {
  readonly kind?: string
  readonly pkg?: { readonly name?: string }
  readonly row?: { readonly rowId?: string }
  readonly id?: string
}

/** Owner props of a detail contribution. */
export interface SectionProps {
  readonly subject?: ClientSubject
}

/** The React surface this file uses; the module table supplies the real package. */
export interface ClientReact {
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
export type RemoteAnswer<T> =
  | T
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error?: { readonly code?: string; readonly message?: string } }

/** One field of the namespace's volatile form schema. */
export interface FieldSchema {
  readonly default?: unknown
}
