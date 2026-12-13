/** Small value helpers shared by the panel, connectors and UI modules. */

import type {
  ClientConnectorAccountsRemote, ClientContext, ClientRemote, ClientSettingsRemote,
  DescribeValue, FieldSchema, RemoteAnswer,
} from './types.js'

// ---------------------------------------------------------------------------
// Small value helpers
// ---------------------------------------------------------------------------

/**
 * Narrow a value to a plain object (arrays and `null` excluded).
 *
 * @param value - the candidate.
 * @returns the object, or `undefined` for anything else.
 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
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
export function withoutKey<T>(source: Record<string, T>, key: string): Record<string, T> {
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
export function reasonOf(error: unknown): { code: string; message: string } {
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
export function isConflict(reason: { code: string; message: string }): boolean {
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
export function unwrap<T>(answer: RemoteAnswer<T>): T {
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
export function schemaFields(schema: unknown): Record<string, FieldSchema> | undefined {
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

/**
 * Turn a stored value into a boolean for a switch.
 *
 * @param value - the stored value.
 * @returns the checked state.
 */
export function asChecked(value: unknown): boolean {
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
export function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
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
export function settingsRemoteOf(ctx: ClientContext): ClientSettingsRemote | undefined {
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
export function connectorAccountsRemoteOf(ctx: ClientContext): ClientConnectorAccountsRemote | undefined {
  const direct = ctx.get?.('remote.connectorAccounts')
  if (direct !== undefined) return direct as ClientConnectorAccountsRemote
  const remote = ctx.remote as Partial<ClientRemote> | undefined
  return remote?.connectorAccounts
}
