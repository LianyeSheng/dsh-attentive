/**
 * Structural types for the parts of the DeepSeek Harness Host API this plugin
 * touches.
 *
 * The package intentionally has no dependency on the harness itself — it is
 * published to npm and installed into profiles whose DSH version moves on its
 * own — so these declarations describe only the members used, with the shapes
 * the Host actually passes. Anything the plugin reads but does not call stays
 * loosely typed on purpose.
 */

/** A registration's disposer. */
export type Disposer = () => void

/** Session header fields this plugin reads. */
export interface SessionHeader {
  /** `'subagent'` for a delegated member's session; absent for a lead. */
  origin?: string
  /** Parent session id of a delegated member. */
  parentSession?: string
}

/** The Session object the Host hands to event listeners. */
export interface Session {
  id: string | number
  header: SessionHeader
}

/** One tool execution, as a tool guard sees it. */
export interface ToolExecution {
  agent?: Agent
  name: string
}

/** A guard's refusal; the Host turns it into a tool error. */
export interface ToolDenial {
  reason: string
  info?: Record<string, unknown>
}

/** `ctx.tools`: registration, per-agent restriction, and guards. */
export interface ToolsService {
  register(tool: unknown): Disposer
  restrict(filter: { deny?: readonly string[] }): Disposer
  guard(guard: (exec: ToolExecution) => ToolDenial | undefined): Disposer
}

/** A live agent; only the fields needed to spot a delegated member. */
export interface Agent {
  id: string | number
  status?: string
  session?: { header?: SessionHeader }
  ctx?: { tools: ToolsService }
}

/** Context handed to a prompt provider. */
export interface PromptTextContext {
  session?: Session
}

/** One prompt section or context block. */
export interface SystemPromptDefinition {
  name: string
  order?: number
  interpolate?: boolean
  text: (context: PromptTextContext) => string
}

/** `ctx.systemPrompt`: the prompt assembly registry. */
export interface SystemPromptService {
  section(definition: SystemPromptDefinition): Disposer
  context(definition: SystemPromptDefinition): Disposer
}

/** One frame of the session-status follow feed. */
export interface SessionStatusFrame {
  type?: string
  state?: { sessionId: string | number }
}

/** `ctx.sessionStatus`: the Host's read-position/reminder feed. */
export interface SessionStatusService {
  follow(signal: AbortSignal): AsyncIterable<SessionStatusFrame>
}

/** `ctx.sessionTitle`: auto-named titles per Session. */
export interface SessionTitleService {
  get(session: Session): { title?: string } | undefined
}

/**
 * A volatile Config field: a stable reference the Host updates in place.
 *
 * `apply` receives this object instead of the field's value, and reading
 * `get()` is the only way to see what the settings service wrote last.
 */
export interface ConfigRef<T> {
  get(): T
}

/** The plugin instance's fiber; opaque here and only forwarded to `settings`. */
export interface Fiber {
  readonly uid?: number | null
}

/** What a plugin may declare about the settings page DSH renders for it. */
export interface SettingsPresentation {
  /** Whether DSH draws its automatic form; `false` means the plugin draws its own page. */
  auto?: boolean
}

/**
 * One row of the composed browser module graph.
 *
 * `id` is the row's package name (the loader entry id is not what the graph
 * publishes), and `config` carries the browser-synced values of that plugin's
 * top-level volatile Config fields.
 */
export interface ClientModuleEntry {
  id?: string
  config?: Record<string, unknown>
}

/**
 * `ctx.clientModules`: the node half of the client module system.
 *
 * Only present in a composition that serves a browser; a headless profile has
 * no such service and the plugin falls through to the other language probes.
 */
export interface ClientModulesService {
  graph(): { entries?: readonly ClientModuleEntry[] }
}

/** One profile entry's configuration, as the settings form service reports it. */
export interface SettingsRow {
  /** Profile entry id (`locale`, `ui-theme`, …). */
  ns?: string
  /** Resolved section: the schema defaults, the profile base and the user layer. */
  value?: unknown
}

/**
 * `ctx.settings`: the schema-derived configuration forms.
 *
 * Reading it is how a Host plugin sees a value another plugin owns in the
 * profile's user settings document, such as the stored language preference.
 */
export interface SettingsService {
  describe(options?: { redactSecrets?: boolean }): readonly SettingsRow[]
  /**
   * Register this plugin instance's page policy.
   *
   * `owner` must be the plugin's own fiber: a child fiber registers the policy
   * for another instance and DSH keeps drawing the automatic form.
   *
   * @param presentation - the page policy; `{ auto: false }` opts out.
   * @param owner - the plugin instance the policy belongs to.
   * @returns the disposer that restores the previous policy.
   */
  configure?(presentation: SettingsPresentation, owner?: Fiber): Disposer
}

/** `ctx.config`: read-only access to another plugin's synced Config. */
export interface ConfigService {
  resolveConfigByPackage<C>(packageName: string): C | undefined
}

/*
 * Connector channels: an extra copy of a notification, sent out of band next to
 * the popup. A channel owns the transport (a CLI, an HTTP call); the Host only
 * decides when to send and what the text says.
 */

/** What one send through an extra connector channel did. */
export interface ConnectorResult {
  /** True when the channel accepted the message. */
  ok: boolean
  /** Child exit code, when there was one. */
  code?: number | null
  /** Short description of a failure, or of why nothing was sent. */
  detail?: string
  /** True when the connector cannot work on this machine at all. */
  unsupported?: boolean
  /** True when the channel deliberately sent nothing (no receiver, no text). */
  skipped?: boolean
}

/**
 * A channel that carries each delivered notification out of band.
 *
 * The contract matches the platform backends: `send` never throws and never
 * rejects, and the caller owns the debug-log row.
 */
export interface Connector {
  /**
   * Send one already-composed text to one receiver.
   *
   * @param text - the notification text, at most two lines.
   * @param target - the receiver; an empty string means "the signed-in account".
   * @returns what the channel did; never rejects.
   */
  send(text: string, target: string): Promise<ConnectorResult>
}

/** A connector that owns child processes and can be torn down on unload. */
export interface DisposableConnector extends Connector {
  /** Kill every child the channel still owns; called when the plugin unloads. */
  dispose(): void
}

/**
 * The Host context as this plugin uses it.
 *
 * `on` is deliberately loose: every listener is typed at its call site, and the
 * Host dispatches each event with its own argument list.
 */
export interface PluginContext {
  effect(effect: () => Disposer | void, label?: string): Disposer
  on(
    event: string,
    listener: (...args: any[]) => unknown,
    options?: { global?: boolean; prepend?: boolean },
  ): Disposer
  get(name: string): unknown
  logger?: { warn?(message: string, error?: unknown): void }
  tools: ToolsService
  agents: { list(): Agent[] }
  systemPrompt: SystemPromptService
  /** This instance's own fiber; a hand-made test context may omit it. */
  fiber?: Fiber
  /**
   * Start a child plugin once the named services exist.
   *
   * A service that is never available leaves the child pending instead of
   * failing the activation, which is what makes `settings` optional.
   */
  inject?(deps: readonly string[], callback: (child: PluginContext) => void): unknown
  /** The settings service, also reachable through `get('settings')`. */
  settings?: SettingsService
}

/** Why a turn ended; `kind` is what most of this plugin branches on. */
export interface TurnReason {
  kind?: string
  error?: { message?: string }
}

/** One `session/event` payload. */
export interface SessionEvent {
  type?: string
  data?: {
    content?: unknown
    message?: { content?: unknown }
    reason?: TurnReason
  }
}

/** What the Host passes to `approval/request`. */
export interface ApprovalRequest {
  agent?: Agent
  reason?: string
  displayReason?: { zh?: string; en?: string }
  toolName?: string
}

/** What the Host passes to `user-questions/request`. */
export interface UserQuestionRequest {
  agent?: Agent
  questions?: readonly { question?: string }[]
}

/**
 * Read an optional Host service without declaring a hard dependency.
 *
 * @param ctx - the plugin context.
 * @param name - the service key.
 * @returns the service, or `undefined` when the composition has none.
 */
export function optionalService<T>(ctx: PluginContext, name: string): T | undefined {
  const value = ctx.get(name)
  return value === undefined || value === null ? undefined : value as T
}
