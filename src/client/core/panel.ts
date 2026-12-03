/**
 * The detail-page panel store: settings namespace discovery, optimistic
 * writes and the Feishu account stream.
 */

import type {
  ClientConfig, ClientContext, ConnectorAccountEntry, ConnectorAccountsView,
  DescribeValue, NamespaceView, RemoteAnswer,
} from './types.js'
import type { FeishuState } from './connectors.js'
import type { PresenceStore } from './presence.js'
import {
  CONNECTOR_FIRST_FRAME_MS, DEBUG_FIELD, FEISHU_PACKAGE, FEISHU_SEND, FEISHU_TARGET, PACKAGE,
} from './constants.js'
import {
  asRecord, connectorAccountsRemoteOf, isConflict, reasonOf, schemaFields,
  settingsRemoteOf, unwrap, withoutKey,
} from './helpers.js'
import { FALLBACKS, SLIDERS, storedFromUi } from './panel-model.js'
import type { Panel, PanelSnapshot } from './panel-model.js'

/**
 * Build the panel state: the settings namespace, its values, and the write path.
 *
 * @param ctx - the client context carrying the Remote namespaces.
 * @param config - the plugin's browser-synced config, read for live values.
 * @param presence - the heartbeat state this panel publishes alongside.
 * @returns the panel.
 */
export function createPanel(ctx: ClientContext, config: ClientConfig | undefined, presence: PresenceStore): Panel {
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
