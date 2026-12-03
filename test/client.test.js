/**
 * dsh-attentive client half: the activity-gated presence heartbeat and the
 * settings panel the Plugins page renders on this bundle's detail page.
 *
 * client.js registers itself through `window.__ModuleLoader__.load` the moment
 * it is imported, so the fake page globals must be installed before the dynamic
 * import. The module body runs once; every test calls the captured factory with
 * a fake `require` to get a fresh activation, then drives it with a fake
 * `setInterval`, a controllable clock, and a minimal React fake that renders the
 * registered Component into a plain tree.
 *
 * The Chinese fixture copy and zh-locale assertions in this file are deliberate
 * localization coverage, not accidental test data: the Feishu fixtures carry
 * the real zh/en copy pairs, and the zh assertions pin the Chinese UI while the
 * English assertions beside them pin the translated UI. Keep them bilingual.
 */
import assert from 'node:assert/strict'
import test, { after, before } from 'node:test'

const CLIENT_URL = new URL('../dist/client.js', import.meta.url)

/** The acknowledge body the client sends for the main-view Session. */
const ACKNOWLEDGE = { type: 'acknowledge', throughTurn: 2147483647 }

/** The subject the panel answers to: this bundle's own detail page. */
const OWN_SUBJECT = { kind: 'bundle', pkg: { name: 'dsh-attentive', version: '0.2.0' } }

const ORIGINALS = {
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  dateNow: Date.now,
}

/** Put the Node globals back; every fake page leaves them untouched. */
function restoreGlobals() {
  for (const name of ['window', 'document']) {
    const descriptor = ORIGINALS[name]
    if (descriptor === undefined) delete globalThis[name]
    else Object.defineProperty(globalThis, name, descriptor)
  }
  globalThis.setInterval = ORIGINALS.setInterval
  globalThis.clearInterval = ORIGINALS.clearInterval
  globalThis.setTimeout = ORIGINALS.setTimeout
  globalThis.clearTimeout = ORIGINALS.clearTimeout
  Date.now = ORIGINALS.dateNow
}

/**
 * Fake browser page: listener registries, mutable visibility/focus, controllable clock.
 * @param {{ visibility?: string, focused?: boolean }} [options]
 */
function createPage({ visibility = 'visible', focused = true } = {}) {
  const page = {
    clock: 1_000_000,
    focused,
    visibility,
    intervals: [],
    timeouts: [],
    windowListeners: [],
    documentListeners: [],
    factory: undefined,
    definition: undefined,
  }

  const target = (store) => ({
    addEventListener(type, listener, options) {
      store.push({
        type,
        listener,
        capture: options === true || options?.capture === true,
        passive: options === true ? false : options?.passive === true,
      })
    },
    removeEventListener(type, listener, options) {
      const capture = options === true || options?.capture === true
      const index = store.findIndex(entry => entry.type === type && entry.listener === listener && entry.capture === capture)
      if (index !== -1) store.splice(index, 1)
    },
  })

  const windowLike = target(page.windowListeners)
  windowLike.__ModuleLoader__ = {
    load(definition) {
      page.definition = definition
      page.factory = definition.factory
    },
  }

  const documentLike = target(page.documentListeners)
  documentLike.hasFocus = () => page.focused
  Object.defineProperty(documentLike, 'visibilityState', {
    get: () => page.visibility,
    enumerable: true,
  })

  /** Deliver one fake event to every listener of that type. */
  page.fire = (scope, type) => {
    const store = scope === 'document' ? page.documentListeners : page.windowListeners
    const matching = store.filter(entry => entry.type === type)
    for (const entry of matching) entry.listener({ type })
    return matching.length
  }

  page.install = () => {
    globalThis.window = windowLike
    globalThis.document = documentLike
    Date.now = () => page.clock
    globalThis.setInterval = (callback, delay) => {
      const id = page.intervals.length + 1
      page.intervals.push({ id, callback, delay })
      return id
    }
    globalThis.clearInterval = (id) => {
      const index = page.intervals.findIndex(entry => entry.id === id)
      if (index !== -1) page.intervals.splice(index, 1)
    }
    // Capture the connector row's first-frame guard so a test can fire it
    // without waiting five real seconds; every other timer stays real.
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (delay !== 5_000) return ORIGINALS.setTimeout(callback, delay, ...args)
      const id = page.timeouts.length + 1
      page.timeouts.push({ id, callback, delay })
      return id
    }
    globalThis.clearTimeout = (id) => {
      const index = page.timeouts.findIndex(entry => entry.id === id)
      if (index !== -1) page.timeouts.splice(index, 1)
      else ORIGINALS.clearTimeout(id)
    }
  }

  page.uninstall = restoreGlobals

  return page
}

// ---------------------------------------------------------------------------
// A minimal React: renders elements into a tree, honours refs and effects, and
// keeps useSyncExternalStore subscriptions so a test can prove they are gone.
// ---------------------------------------------------------------------------

/** Walk a rendered tree, visiting every element node. */
function visit(node, callback) {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (Array.isArray(node)) {
    for (const child of node) visit(child, callback)
    return
  }
  if (typeof node !== 'object') return
  callback(node)
  for (const child of node.children ?? []) visit(child, callback)
}

/** Find every element node matching a predicate. */
function findAll(node, predicate) {
  const found = []
  visit(node, (candidate) => { if (predicate(candidate)) found.push(candidate) })
  return found
}

/** Every piece of text under a rendered tree, in document order. */
function textOf(node) {
  const parts = []
  const walk = (value) => {
    if (value === null || value === undefined || typeof value === 'boolean') return
    if (Array.isArray(value)) {
      for (const child of value) walk(child)
      return
    }
    if (typeof value === 'string' || typeof value === 'number') {
      parts.push(String(value))
      return
    }
    if (typeof value === 'object') for (const child of value.children ?? []) walk(child)
  }
  walk(node)
  return parts.join('')
}

/** Build the React fake one activation renders with. */
function createReactHarness() {
  const pending = []
  const cleanups = []
  /** Every subscription this fake ever opened, so an unmount cannot hide one. */
  const subscriptions = []
  const live = []

  const harness = {
    react: undefined,
    /** Render the registered Component once and run the effects it queued. */
    render(component, props) {
      pending.length = 0
      const tree = component(props)
      const queued = pending.splice(0)
      for (const effect of queued) {
        const cleanup = effect()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      }
      return tree
    },
    /** How many store notifications reached a mounted subscription, all told. */
    notifications() {
      return subscriptions.reduce((total, record) => total + record.renders, 0)
    },
    /** React's unmount: detach every subscription, then run every effect cleanup. */
    unmount() {
      for (const record of live.splice(0)) record.dispose()
      for (const cleanup of cleanups.splice(0).reverse()) cleanup()
    },
  }

  harness.react = {
    createElement(type, props, ...children) {
      if (typeof type === 'function') {
        const { ref: _ref, ...rest } = props ?? {}
        return type({ ...rest, children: children.length > 1 ? children : children[0] })
      }
      const listeners = new Map()
      const element = { type, props: { ...(props ?? {}) }, children }
      element.addEventListener = (name, listener) => {
        const list = listeners.get(name) ?? []
        list.push(listener)
        listeners.set(name, list)
      }
      element.removeEventListener = (name, listener) => {
        const list = listeners.get(name) ?? []
        const index = list.indexOf(listener)
        if (index !== -1) list.splice(index, 1)
      }
      element.listenerCount = name => (listeners.get(name) ?? []).length
      element.fire = (name, payload = {}) => {
        for (const listener of [...(listeners.get(name) ?? [])]) listener({ type: name, target: element, ...payload })
      }
      const ref = props?.ref
      if (ref !== null && ref !== undefined) {
        if (typeof ref === 'function') ref(element)
        else ref.current = element
      }
      return element
    },
    useRef(initial) {
      return { current: initial }
    },
    useEffect(effect) {
      pending.push(effect)
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      const record = { renders: 0, dispose: undefined }
      record.dispose = subscribe(() => { record.renders += 1 })
      subscriptions.push(record)
      live.push(record)
      return getSnapshot()
    },
  }

  return harness
}

// ---------------------------------------------------------------------------
// The fake settings namespace the panel reads and writes.
// ---------------------------------------------------------------------------

/** Every field the panel can change, as a Schemastery node per field. */
const SCHEMA_FIELDS = {
  language: { type: 'union', meta: { default: 'auto' }, list: [] },
  activityHoldMs: { type: 'number', meta: { default: 6000, min: 3000, max: 600000 } },
  presenceWindowMs: { type: 'number', meta: { default: 1500 } },
  soundEnabled: { type: 'boolean', meta: { default: true } },
  volume: { type: 'number', meta: { default: 0.85 } },
  notifyOnCompleted: { type: 'boolean', meta: { default: true } },
  notifyOnError: { type: 'boolean', meta: { default: true } },
  notifyOnAttention: { type: 'boolean', meta: { default: true } },
  notifyOnAborted: { type: 'boolean', meta: { default: false } },
  dndNotifyCompleted: { type: 'boolean', meta: { default: false } },
  dndNotifyBlocked: { type: 'boolean', meta: { default: false } },
  dndNotifyError: { type: 'boolean', meta: { default: false } },
  suppressWhileChildrenRun: { type: 'boolean', meta: { default: true } },
  debugPresence: { type: 'boolean', meta: { default: false } },
  feishuSend: { type: 'boolean', meta: { default: false } },
  feishuTarget: { type: 'string', meta: { default: '' } },
}

/**
 * The reference envelope `schema.toJSON()` produces: an object node whose
 * children are uids into one table.
 * @param {object} fields - field name to serialized node.
 */
function schemaEnvelope(fields) {
  const refs = { 1: { type: 'object', meta: {}, dict: {} } }
  let uid = 2
  for (const [name, node] of Object.entries(fields)) {
    refs[1].dict[name] = uid
    refs[uid] = node
    uid += 1
  }
  return { uid: 1, refs }
}

/**
 * Fake `ctx.remote.settings`.
 * @param {{ ns?: string | null, revision?: number, value?: object, fields?: object,
 *   writable?: boolean, describeError?: Error, conflictOnce?: boolean }} [options]
 */
function createSettings({
  ns = 'include:dsh-attentive',
  revision = 3,
  value = {},
  fields = SCHEMA_FIELDS,
  writable = true,
  describeError,
  conflictOnce = false,
} = {}) {
  const calls = { describe: 0, update: [] }
  let currentRevision = revision
  let currentValue = { ...value }
  const view = () => ({
    ns,
    revision: currentRevision,
    schema: schemaEnvelope(fields),
    value: currentValue,
    applies: 'live',
  })

  const api = {
    async describe() {
      calls.describe += 1
      if (describeError !== undefined) throw describeError
      return {
        ok: true,
        value: { writable, hasDocument: true, namespaces: ns === null ? [] : [view()] },
      }
    },
    async update(namespace, patch, expected) {
      calls.update.push({ ns: namespace, patch, expected })
      if (conflictOnce && calls.update.length === 1) {
        // Someone else wrote first: the stored revision moves under the caller.
        currentRevision += 1
        return { ok: false, error: { code: 'settings/conflict', message: `settings revision ${expected} is stale` } }
      }
      if (expected !== undefined && expected !== currentRevision) {
        return { ok: false, error: { code: 'settings/conflict', message: `settings revision ${expected} is stale` } }
      }
      currentRevision += 1
      currentValue = { ...currentValue, ...patch }
      return { ok: true, value: view() }
    },
  }

  return { api, calls, view }
}

// ---------------------------------------------------------------------------
// The fake connector-accounts Remote the Feishu row follows.
// ---------------------------------------------------------------------------

/** One Feishu account entry in the phase a test needs, with the real copy shape. */
function feishuAccount(phase, { detail, status } = {}) {
  return {
    key: '@deepseek-ai/dsh-feishu',
    packageName: '@deepseek-ai/dsh-feishu',
    copy: {
      title: { zh: '飞书账号', en: 'Feishu account' },
      hint: { zh: '飞书账号与终端里的飞书 CLI 共用。', en: 'Shared with the Feishu CLI in the terminal.' },
    },
    display: {
      phase,
      status: status ?? { zh: '已连接', en: 'Connected' },
      detail: detail ?? {
        zh: '已登录为 林小满。可以在对话中直接请 Agent 使用飞书。',
        en: 'Signed in as 林小满. Ask the agent to use Feishu directly in a conversation.',
      },
      buttons: [],
      notes: [],
    },
  }
}

/**
 * A push-driven stand-in for `ctx.remote.connectorAccounts`.
 *
 * `watch(signal)` returns an async iterable fed by `push`, so a test can prove
 * both the live update and the abort on teardown. `fail` rejects the pending
 * read the way a lost carrier would.
 */
function createConnectorAccounts() {
  const calls = { watch: [], start: [], cancel: [] }
  const signals = []
  const queue = []
  let wake = null
  let closed = false
  let failure = null

  const wakeUp = () => {
    if (wake === null) return
    const resolve = wake
    wake = null
    resolve()
  }

  async function* frames() {
    while (true) {
      if (failure !== null) {
        const error = failure
        failure = null
        throw error
      }
      if (queue.length > 0) {
        yield queue.shift()
        continue
      }
      if (closed) return
      await new Promise((resolve) => { wake = resolve })
    }
  }

  const api = {
    watch(signal) {
      calls.watch.push(signal)
      if (signal !== undefined) {
        signals.push(signal)
        signal.addEventListener('abort', () => { closed = true; wakeUp() })
      }
      const iterator = frames()[Symbol.asyncIterator]()
      return {
        [Symbol.asyncIterator]() { return this },
        next: () => iterator.next(),
        return: value => iterator.return(value),
        send() {},
        end() {},
        dispose() { closed = true; wakeUp() },
      }
    },
    start(key, operation) {
      calls.start.push({ key, operation })
      return Promise.resolve()
    },
    cancel(key, id) {
      calls.cancel.push({ key, id })
      return Promise.resolve()
    },
  }

  return {
    api,
    calls,
    signals,
    /** Publish one snapshot of the registered accounts. */
    push(accounts) {
      queue.push({ accounts })
      wakeUp()
    },
    /** Fail the pending read, as a lost carrier would. */
    fail(error) {
      failure = error
      wakeUp()
    },
  }
}

// ---------------------------------------------------------------------------
// Loading the built bundle once, then activating it per test.
// ---------------------------------------------------------------------------

let createClient
let activeReact

/** The `require` the static bundle receives: the module table's `react` and nothing else. */
function fakeRequire(specifier) {
  if (specifier === 'react') {
    assert.notEqual(activeReact, undefined, 'the client asked for react before a harness was installed')
    return activeReact
  }
  throw new Error(`the client requested an unexpected module "${specifier}"`)
}

/** Let every pending microtask (the async settings read) settle. */
function settle() {
  return new Promise(resolve => setTimeout(resolve, 0))
}

before(async () => {
  const bootstrap = createPage()
  bootstrap.install()
  try {
    await import(CLIENT_URL.href)
  } finally {
    bootstrap.uninstall()
  }
  createClient = bootstrap.factory
  assert.equal(typeof createClient, 'function', 'client.js must register a factory')
})

after(restoreGlobals)

/**
 * Install a fake page, build the minimal client Context, apply the plugin once.
 * @param {{ config?: object, byId?: object, visibility?: string, focused?: boolean,
 *   locale?: string, settings?: object, settingsRemote?: 'remote' | 'get' | 'absent',
 *   connectors?: object, connectorsRemote?: 'remote' | 'get' | 'absent' }} [options]
 */
function start({
  config,
  byId = { s1: { id: 's1', retainedBy: { mainView: 1 } } },
  visibility = 'visible',
  focused = true,
  locale = 'zh',
  settings,
  settingsRemote = 'remote',
  connectors,
  connectorsRemote = 'remote',
} = {}) {
  const page = createPage({ visibility, focused })
  page.install()

  const marks = []
  const disposers = []
  const registrations = []
  const localeListeners = new Set()
  const localeState = { active: locale }
  const settingsFake = settings ?? createSettings()
  const connectorFake = connectors
  const harness = createReactHarness()

  const ctx = {
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
    sessions: { list: { getSnapshot: () => ({ byId }) } },
    remote: {
      sessionStatus: {
        mark(id, payload) {
          marks.push({ id, payload })
          return Promise.resolve()
        },
      },
      ...settingsRemote === 'remote' ? { settings: settingsFake.api } : {},
      ...connectorFake !== undefined && connectorsRemote === 'remote' ? { connectorAccounts: connectorFake.api } : {},
    },
    // The settings namespace is an optional service: the panel reads it with
    // ctx.get() so a profile without a settings page still keeps its heartbeat.
    ...settingsRemote === 'absent' && !(connectorFake !== undefined && connectorsRemote === 'get') ? {} : {
      get(name) {
        if (name === 'remote.settings' && settingsRemote === 'get') return settingsFake.api
        if (name === 'remote.connectorAccounts') {
          return connectorFake !== undefined && connectorsRemote === 'get' ? connectorFake.api : undefined
        }
        return undefined
      },
    },
    slots: {
      inject(_name, callback) {
        return callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
    locale: {
      getLocale: () => ({ active: localeState.active, revision: 0 }),
      subscribe(listener) {
        localeListeners.add(listener)
        return () => { localeListeners.delete(listener) }
      },
    },
  }

  activeReact = harness.react
  const plugin = createClient(fakeRequire)
  try {
    plugin.apply(ctx, config)
  } catch (error) {
    restoreGlobals()
    throw error
  }

  const run = {
    page,
    marks,
    ctx,
    plugin,
    react: harness,
    settings: settingsFake,
    connectors: connectorFake,
    registrations,
    /** The `plugins.detail.section` entry this activation registered. */
    get section() {
      return registrations.find(entry => entry.options.id === 'dsh-attentive:settings')
    },
    settle,
    /** Switch the DSH interface language, as the locale service would. */
    setLocale(next) {
      localeState.active = next
      for (const listener of [...localeListeners]) listener()
    },
    /** Run every registered interval callback once, as one timer tick would. */
    tick() {
      for (const entry of page.intervals.slice()) entry.callback()
    },
    /** Call the disposer the client returned to `ctx.effect`. */
    dispose() {
      while (disposers.length > 0) disposers.pop()()
    },
    stop() {
      try {
        while (disposers.length > 0) disposers.pop()()
      } finally {
        restoreGlobals()
      }
    },
  }
  return run
}

/**
 * Render the registered section and return the tree plus the query helpers the
 * assertions use.
 * @param {object} run - the activation to render.
 * @param {{ subject?: object }} [options]
 */
function render(run, { subject = OWN_SUBJECT } = {}) {
  const tree = run.react.render(run.section.component, { subject })
  return {
    tree,
    text: textOf(tree),
    sections: findAll(tree, node => node.props?.['data-notify-section'] !== undefined)
      .map(node => node.props['data-notify-section']),
    switches: findAll(tree, node => node.props?.role === 'switch'),
    rows: findAll(tree, node => node.props?.['data-notify-row'] !== undefined)
      .map(node => node.props['data-notify-row']),
    /** The control carrying one field: switch, slider, or segmented group. */
    field(name) {
      return findAll(tree, node => node.props?.['data-notify-field'] === name)[0]
    },
    /** The selectable segments of the language control. */
    choices() {
      return findAll(tree, node => node.props?.['data-notify-choice'] !== undefined)
    },
    presence() {
      return findAll(tree, node => node.props?.['data-notify-presence'] !== undefined)[0]
    },
  }
}

/**
 * Mount the section the way the detail page does, let the settings read settle,
 * and render again with the answered state.
 * @param {object} run - the activation to render.
 * @param {{ subject?: object }} [options]
 */
async function open(run, options) {
  render(run, options)
  await run.settle()
  return render(run, options)
}

// ---------------------------------------------------------------------------
// Heartbeat
// ---------------------------------------------------------------------------

test('a tick after the default hold with no interaction leaves the Session unmarked', () => {
  const run = start()
  try {
    assert.equal(run.marks.length, 0, 'apply 本身不发送心跳')
    run.page.clock += 30_001
    run.tick()
    assert.equal(run.marks.length, 0)
  } finally {
    run.stop()
  }
})

test('a tick after pointermove marks the main-view Session', () => {
  const run = start()
  try {
    assert.equal(run.page.fire('window', 'pointermove'), 1)
    run.page.clock += 5_000
    run.tick()
    assert.deepEqual(run.marks, [{ id: 's1', payload: ACKNOWLEDGE }])
  } finally {
    run.stop()
  }
})

test('marking stops once the last interaction is older than the hold', () => {
  const run = start({ config: { activityHoldMs: { get: () => 1_000 } } })
  try {
    run.page.fire('window', 'wheel')
    run.page.clock += 900
    run.tick()
    assert.equal(run.marks.length, 1)

    run.page.clock += 200
    run.tick()
    assert.equal(run.marks.length, 1, '静默超过 hold 后这一拍不发心跳')

    run.page.fire('window', 'keydown')
    run.tick()
    assert.equal(run.marks.length, 2, '新的交互重新开始计时')
  } finally {
    run.stop()
  }
})

test('activityHoldMs is re-read every tick, so a changed value applies immediately', () => {
  let hold = 20_000
  const config = { activityHoldMs: { get: () => hold } }
  const run = start({ config })
  try {
    run.page.clock += 5_000
    run.tick()
    assert.equal(run.marks.length, 1)

    hold = 1_000
    run.page.clock += 1
    run.tick()
    assert.equal(run.marks.length, 1, '调小 hold 后无需重新 apply 就生效')

    hold = 60_000
    run.page.fire('window', 'pointerdown')
    run.page.clock += 50_000
    run.tick()
    assert.equal(run.marks.length, 2, '调大 hold 后无需重新 apply 就生效')
  } finally {
    run.stop()
  }
})

test('the cleanup removes the interval and every listener', () => {
  const run = start()
  try {
    assert.equal(run.page.intervals.length, 1)
    assert.equal(run.page.intervals[0].delay, 1_000)
    assert.equal(run.page.windowListeners.length, 7)
    assert.equal(run.page.documentListeners.length, 1)

    run.dispose()

    assert.equal(run.page.intervals.length, 0)
    assert.equal(run.page.windowListeners.length, 0)
    assert.equal(run.page.documentListeners.length, 0)
    assert.equal(run.page.fire('window', 'pointermove'), 0)
    assert.equal(run.page.fire('document', 'visibilitychange'), 0)
    assert.equal(run.marks.length, 0)
  } finally {
    run.stop()
  }
})

test('an unfocused window or a hidden page leaves the Session unmarked', () => {
  const run = start()
  try {
    run.page.focused = false
    run.page.fire('window', 'pointermove')
    run.tick()
    assert.equal(run.marks.length, 0, '聚焦丢失时即使刚有交互也不发')

    run.page.focused = true
    run.page.visibility = 'hidden'
    run.page.fire('window', 'pointermove')
    run.tick()
    assert.equal(run.marks.length, 0, '页面隐藏时即使刚有交互也不发')

    run.page.visibility = 'visible'
    run.tick()
    assert.equal(run.marks.length, 1)
  } finally {
    run.stop()
  }
})

test('focus and visibilitychange each count as one activity while visible and focused', () => {
  const run = start({ config: { activityHoldMs: { get: () => 1_000 } } })
  try {
    run.page.clock += 5_000
    run.tick()
    assert.equal(run.marks.length, 0)

    run.page.fire('window', 'focus')
    run.tick()
    assert.equal(run.marks.length, 1, 'focus 把页面切回来算活动')

    run.page.clock += 5_000
    run.page.visibility = 'hidden'
    run.page.fire('document', 'visibilitychange')
    run.page.visibility = 'visible'
    run.tick()
    assert.equal(run.marks.length, 1, '隐藏时的 visibilitychange 不算活动')

    run.page.fire('document', 'visibilitychange')
    run.tick()
    assert.equal(run.marks.length, 2, '可见的 visibilitychange 算活动')
  } finally {
    run.stop()
  }
})

test('the interaction events register with the right passive/capture options', () => {
  const run = start()
  try {
    assert.deepEqual(
      run.page.windowListeners.map(entry => entry.type).sort(),
      ['focus', 'keydown', 'pointerdown', 'pointermove', 'scroll', 'touchstart', 'wheel'],
    )
    for (const entry of run.page.windowListeners) {
      assert.equal(entry.passive, entry.type !== 'focus', `${entry.type} passive 选项`)
    }
    assert.equal(run.page.windowListeners.find(entry => entry.type === 'scroll').capture, true)
    assert.equal(run.page.windowListeners.find(entry => entry.type === 'pointermove').capture, false)
    assert.deepEqual(run.page.documentListeners.map(entry => entry.type), ['visibilitychange'])
    assert.deepEqual([...run.plugin.inject].sort(), [
      'locale', 'remote', 'remote.sessionStatus', 'sessions', 'slots',
    ])
    assert.equal(run.plugin.inject.includes('remote.settings'), false,
      'the settings namespace stays optional: a profile without it still beats')
    assert.ok(run.plugin.inject.includes('slots'), '面板需要 slots 才能注册 section')
  } finally {
    run.stop()
  }
})

test('a tick with no main-view Session marks nothing', () => {
  const run = start({ byId: { s1: { id: 's1', retainedBy: { mainView: 0 } } } })
  try {
    run.page.fire('window', 'pointermove')
    run.tick()
    assert.equal(run.marks.length, 0)
  } finally {
    run.stop()
  }
})

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------

test('the injected locale resolver follows the Host language contract', () => {
  const { resolveLocale } = start().plugin.internals
  try {
    const cases = [
      ['auto', 'zh', 'zh'],
      ['auto', 'zh-CN', 'zh'],
      ['auto', 'zh_Hant', 'zh'],
      ['auto', 'en', 'en'],
      ['auto', 'ja', 'en'],
      ['auto', undefined, 'en'],
      ['en', 'zh', 'en'],
      ['zh', 'en', 'zh'],
      ['AUTO', 'ZH-CN', 'zh'],
    ]
    for (const [forced, active, expected] of cases) {
      assert.equal(
        resolveLocale({ override: forced, preference: active }),
        expected,
        `resolveLocale({ override: ${forced}, preference: ${active} })`,
      )
    }
  } finally {
    restoreGlobals()
  }
})

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

test('any subject that is not this bundle returns null', () => {
  const run = start()
  try {
    assert.equal(render(run, { subject: { kind: 'item', id: 'someone-else' } }).tree, null)
    assert.equal(render(run, { subject: { kind: 'bundle', pkg: { name: '@acme/other' } } }).tree, null)
    assert.equal(render(run, { subject: { kind: 'row', pkg: { name: 'other' } } }).tree, null)
    assert.notEqual(render(run).tree, null, '本插件的 bundle 页面要渲染')
    assert.notEqual(render(run, { subject: { kind: 'row', pkg: { name: 'dsh-attentive' } } }).tree, null)
  } finally {
    run.stop()
  }
})

test('settings are not read until the bundle detail page opens', async () => {
  const connectors = createConnectorAccounts()
  const run = start({ connectors })
  try {
    await run.settle()
    assert.equal(run.settings.calls.describe, 0, '激活本身不发 Remote 读')
    assert.equal(connectors.calls.watch.length, 0, '激活本身不探测连接器账号')

    render(run, { subject: { kind: 'bundle', pkg: { name: '@acme/other' } } })
    await run.settle()
    assert.equal(run.settings.calls.describe, 0, '别人插件的页面也不读')
    assert.equal(connectors.calls.watch.length, 0, '别人插件的页面也不探测连接器')

    await open(run)
    assert.equal(run.settings.calls.describe, 1, '打开后才读一次')
    assert.equal(connectors.calls.watch.length, 1, '打开后才探测一次连接器账号')
    await open(run)
    assert.equal(run.settings.calls.describe, 1, '再次挂载不重复读')
    assert.equal(connectors.calls.watch.length, 1, '同一次挂载内不重复探测连接器')
  } finally {
    run.stop()
  }
})

test('the five section titles follow the interface language', async () => {
  const run = start()
  try {
    const zh = await open(run)
    assert.deepEqual(zh.sections, ['settings', 'connectors', 'notifications', 'dnd', 'developer'])
    assert.match(zh.text, /设置/)
    assert.match(zh.text, /连接器/)
    assert.match(zh.text, /通知/)
    assert.match(zh.text, /勿扰时通知/)
    assert.match(zh.text, /开发者/)

    run.setLocale('en')
    const en = render(run)
    assert.deepEqual(en.sections, ['settings', 'connectors', 'notifications', 'dnd', 'developer'])
    assert.match(en.text, /Settings/)
    assert.match(en.text, /Connectors/)
    assert.match(en.text, /Notifications/)
    assert.match(en.text, /During Do Not Disturb/)
    assert.match(en.text, /Developer/)
    assert.doesNotMatch(en.text, /连接器/)
    assert.doesNotMatch(en.text, /开发者/)
  } finally {
    run.stop()
  }
})

test('the plugin language setting overrides the interface language', async () => {
  const run = start({ settings: createSettings({ value: { language: 'en' } }) })
  try {
    const view = await open(run)
    assert.match(view.text, /Settings/)
    assert.doesNotMatch(view.text, /设置/)
  } finally {
    run.stop()
  }
})

test('the controls cover every field in the settings, connectors, notifications, DND and developer sections', async () => {
  const run = start()
  try {
    const view = await open(run)
    assert.deepEqual(view.rows, [
      'language',
      'activityHoldMs',
      'presenceWindowMs',
      'volume',
      'feishuSend',
      'notifyOnCompleted',
      'notifyOnError',
      'notifyOnAttention',
      'notifyOnAborted',
      'suppressWhileChildrenRun',
      'dndNotifyCompleted',
      'dndNotifyBlocked',
      'dndNotifyError',
      'debugPresence',
    ])
    assert.equal(view.switches.length, 10, '飞书开关、五个通知开关、三个勿扰开关加调试模式')
    assert.match(view.text, /勿扰时仍提醒任务完成/)
    assert.match(view.text, /勿扰时仍提醒阻塞/)
    assert.match(view.text, /勿扰时仍提醒出错/)
    assert.equal(view.field('feishuSend').props.disabled, true, '没有连接器时飞书开关禁用')

    for (const [field, range] of Object.entries({
      activityHoldMs: ['3', '600', '1'],
      presenceWindowMs: ['1', '10', '0.5'],
      volume: ['0', '100', '1'],
    })) {
      const slider = view.field(field)
      assert.equal(slider.props.type, 'range', `${field} 是滑块`)
      assert.equal(String(slider.props.min), range[0], `${field} min`)
      assert.equal(String(slider.props.max), range[1], `${field} max`)
      assert.equal(String(slider.props.step), range[2], `${field} step`)
    }

    assert.deepEqual(view.choices().map(button => button.props['data-notify-choice']), ['auto', 'zh', 'en'])
    assert.match(textOf(view.choices()), /自动/)
    assert.match(textOf(view.choices()), /中文/)
    assert.match(textOf(view.choices()), /English/)
    assert.match(view.text, /6 秒/, '离开间隔的默认读数按秒显示')
    assert.match(view.text, /85%/)
  } finally {
    run.stop()
  }
})

test('音量行的喇叭按钮直接开关声音，静音时滑块禁用', async () => {
  const run = start()
  try {
    let view = await open(run)
    const sound = view.field('soundEnabled')
    assert.equal(sound.props.type, 'button', '声音开关是按钮，不是滑块')
    assert.equal(sound.props['aria-pressed'], true, '默认有声')
    assert.equal(sound.props.title, '静音', '有声时按钮的动作是静音')
    assert.equal(view.field('volume').props.disabled, false)

    sound.props.onClick()
    await run.settle()
    assert.deepEqual(run.settings.calls.update, [
      { ns: 'include:dsh-attentive', patch: { soundEnabled: false }, expected: 3 },
    ])

    view = render(run)
    assert.equal(view.field('soundEnabled').props['aria-pressed'], false, '写入后乐观显示为静音')
    assert.equal(view.field('soundEnabled').props.title, '开启声音')
    assert.equal(view.field('volume').props.disabled, true, '静音时音量滑块不可用')

    view.field('soundEnabled').props.onClick()
    await run.settle()
    view = render(run)
    assert.equal(view.field('soundEnabled').props['aria-pressed'], true)
    assert.equal(view.field('volume').props.disabled, false, '恢复有声后滑块重新可用')
    assert.deepEqual(run.settings.calls.update[1], {
      ns: 'include:dsh-attentive',
      patch: { soundEnabled: true },
      expected: 4,
    })
  } finally {
    run.stop()
  }
})

test('旧 schema 没有声音字段时按钮禁用，音量滑块保持可用', async () => {
  const fields = { ...SCHEMA_FIELDS }
  delete fields.soundEnabled
  const run = start({ settings: createSettings({ fields }) })
  try {
    const view = await open(run)
    assert.equal(view.field('soundEnabled').props.disabled, true, '无法写入就不给按')
    assert.match(view.field('soundEnabled').props.title, /改不了/, '禁用时说明原因')
    assert.equal(view.field('volume').props.disabled, false, '旧 schema 仍按原来的音量设置工作')
  } finally {
    run.stop()
  }
})

test('a switch click writes at once with the revision and returns the next one', async () => {
  const run = start()
  try {
    let view = await open(run)
    const debug = view.field('debugPresence')
    assert.equal(debug.props['aria-checked'], false, '调试模式默认关')

    debug.props.onClick()
    await run.settle()
    assert.deepEqual(run.settings.calls.update, [
      { ns: 'include:dsh-attentive', patch: { debugPresence: true }, expected: 3 },
    ])

    view = render(run)
    assert.equal(view.field('debugPresence').props['aria-checked'], true, '写入后乐观显示为开')
    view.field('debugPresence').props.onClick()
    await run.settle()
    assert.deepEqual(run.settings.calls.update[1], {
      ns: 'include:dsh-attentive',
      patch: { debugPresence: false },
      expected: 4,
    })
  } finally {
    run.stop()
  }
})

test('a segmented button writes the language setting', async () => {
  const run = start()
  try {
    const view = await open(run)
    const english = view.choices().find(button => button.props['data-notify-choice'] === 'en')
    english.props.onClick()
    await run.settle()
    assert.deepEqual(run.settings.calls.update, [
      { ns: 'include:dsh-attentive', patch: { language: 'en' }, expected: 3 },
    ])
    assert.equal(render(run).choices().find(button => button.props['aria-checked']).props['data-notify-choice'], 'en')
  } finally {
    run.stop()
  }
})

test('a stored value beyond the slider range is still shown truthfully', async () => {
  const run = start({ settings: createSettings({ value: { presenceWindowMs: 30_000 } }) })
  try {
    const view = await open(run)
    const slider = view.field('presenceWindowMs')
    assert.equal(slider.props.value, 30, '30 秒不会显示成上限 10 秒')
    assert.equal(slider.props.max, 30, '滑块自己放宽到真实取值')
    assert.match(view.text, /30 秒/)
  } finally {
    run.stop()
  }
})

test('dragging a slider changes only the local readout; releasing writes it in milliseconds', async () => {
  const run = start()
  try {
    let view = await open(run)
    let slider = view.field('activityHoldMs')
    assert.equal(slider.props.value, 6, '默认 6 秒')

    slider.props.onInput({ target: { value: '45' } })
    view = render(run)
    assert.match(view.text, /45 秒/, '拖动中读数是 45 秒')
    assert.equal(run.settings.calls.update.length, 0, 'input 事件不写')

    slider = view.field('activityHoldMs')
    slider.fire('change')
    await run.settle()
    assert.deepEqual(run.settings.calls.update, [
      { ns: 'include:dsh-attentive', patch: { activityHoldMs: 45000 }, expected: 3 },
    ])

    view = render(run)
    assert.equal(view.field('activityHoldMs').props.value, 45, '写入后仍停在松手的位置')
    assert.match(view.text, /45 秒/)
  } finally {
    run.stop()
  }
})

test('a write conflict re-describes and retries once with the new revision', async () => {
  const run = start({ settings: createSettings({ conflictOnce: true }) })
  try {
    ;(await open(run)).field('notifyOnError').props.onClick()
    await run.settle()

    assert.deepEqual(run.settings.calls.update.map(call => call.expected), [3, 4])
    assert.equal(run.settings.calls.describe, 2, '冲突后重新读一次命名空间')
    assert.doesNotMatch(render(run).text, /没保存成功/, '重试成功后不留错误行')
  } finally {
    run.stop()
  }
})

test('with debug mode on the status line follows the heartbeat snapshot', async () => {
  const run = start({ settings: createSettings({ value: { debugPresence: true } }) })
  try {
    await open(run)
    run.page.fire('window', 'pointermove')
    run.tick()

    let view = render(run)
    assert.equal(view.field('debugPresence').props['aria-checked'], true)
    assert.equal(view.presence().props['data-notify-presence'], 'watching')
    assert.match(view.text, /正在看/)
    assert.match(view.text, /心跳正常 · 最近一次交互 0 秒前/)
    assert.match(view.text, /已上报心跳 1 次/)

    run.page.focused = false
    run.tick()
    view = render(run)
    assert.equal(view.presence().props['data-notify-presence'], 'away')
    assert.match(view.text, /没在看/)
    assert.match(view.text, /页面不可见或未聚焦/)
    assert.match(view.text, /已上报心跳 1 次/, '没在看的那一拍不计数')

    run.page.focused = true
    run.page.fire('window', 'pointermove')
    run.page.clock += 31_000
    run.tick()
    view = render(run)
    assert.equal(view.presence().props['data-notify-presence'], 'away')
    assert.match(view.text, /超过 31 秒没有交互/)
  } finally {
    run.stop()
  }
})

test('with debug mode off no status line renders', async () => {
  const run = start()
  try {
    const view = await open(run)
    assert.equal(view.presence(), undefined)
    assert.doesNotMatch(view.text, /心跳正常/)
    assert.doesNotMatch(view.text, /已上报心跳/)
    assert.match(view.text, /调试模式/, '开关行本身仍在')
  } finally {
    run.stop()
  }
})

test('a missing settings service disables the controls with a notice instead of crashing', async () => {
  const run = start({ settings: createSettings({ describeError: new Error('no settings provider is mounted') }) })
  try {
    const view = await open(run)
    assert.match(view.text, /这个 profile 没有启用设置服务，改不了/)
    assert.equal(view.switches.length, 10, '控件仍然渲染，只是禁用')
    for (const control of view.switches) assert.equal(control.props.disabled, true)
    for (const field of ['activityHoldMs', 'volume']) {
      assert.equal(view.field(field).props.disabled, true)
    }
    assert.equal(view.field('language').props.style.opacity, 0.5)
  } finally {
    run.stop()
  }
})

test('the panel still writes when the settings namespace is only exposed through ctx.get', async () => {
  const run = start({ settingsRemote: 'get' })
  try {
    const view = await open(run)
    assert.equal(view.field('notifyOnCompleted').props.disabled, false,
      'the optional service was found through ctx.get')
    view.field('debugPresence').props.onClick()
    await settle()
    assert.equal(run.settings.calls.update.length, 1, 'writes go through the namespace resolved at call time')
    assert.equal(run.settings.calls.update[0].patch.debugPresence, true)
  } finally {
    run.stop()
  }
})

test('the heartbeat still reports with no settings service at all', async () => {
  const run = start({ settingsRemote: 'absent' })
  try {
    const view = await open(run)
    assert.match(view.text, /这个 profile 没有启用设置服务，改不了/)
    // The heartbeat is the core of the browser half and must not depend on the
    // namespace that only the panel needs.
    run.tick()
    assert.equal(run.marks.length >= 1, true, 'the presence mark still reaches the Host')
  } finally {
    run.stop()
  }
})

test('a profile without the plugin namespace gets the same notice', async () => {
  const run = start({ settings: createSettings({ ns: null }) })
  try {
    const view = await open(run)
    assert.match(view.text, /这个 profile 没有启用设置服务，改不了/)
    assert.equal(view.field('notifyOnCompleted').props.disabled, true)
  } finally {
    run.stop()
  }
})

test('only volatile fields stay editable; the rest disable and keep their tooltip', async () => {
  const fields = { ...SCHEMA_FIELDS }
  delete fields.notifyOnError
  delete fields.language
  const run = start({ settings: createSettings({ fields }) })
  try {
    const view = await open(run)
    assert.equal(view.field('notifyOnCompleted').props.disabled, false, 'volatile 字段可改')
    assert.equal(view.field('notifyOnCompleted').props.title, undefined)
    assert.equal(view.field('notifyOnError').props.disabled, true, '非 volatile 字段禁用')
    assert.match(view.field('notifyOnError').props.title, /改不了/)
    assert.equal(view.field('language').props.style.opacity, 0.5, '分段控件同样禁用')
    assert.equal(view.choices()[0].props.disabled, true)
  } finally {
    run.stop()
  }
})

test('unmounting the component clears subscriptions and native listeners', async () => {
  const run = start()
  try {
    const view = await open(run)
    const slider = view.field('activityHoldMs')
    assert.equal(slider.listenerCount('change'), 1, '松手监听挂在原生 change 上')

    run.tick()
    const before = run.react.notifications()
    assert.ok(before >= 1, '组件订阅了面板状态')

    run.react.unmount()

    assert.equal(slider.listenerCount('change'), 0, 'effect 清理移除了原生监听')
    run.tick()
    assert.equal(run.react.notifications(), before, '卸载后心跳不再通知组件')
  } finally {
    run.stop()
  }
})

test('the presence store snapshot and subscription contract', () => {
  const run = start({ config: { activityHoldMs: { get: () => 1_000 } } })
  try {
    const { createPresenceStore } = run.plugin.internals
    let reports = 0
    const store = createPresenceStore({ holdMs: () => 1_000, report: () => { reports += 1 } })
    let notifications = 0
    const dispose = store.subscribe(() => { notifications += 1 })

    store.beat()
    const snapshot = store.getSnapshot()
    assert.equal(reports, 1, '正在看的一拍上报一次')
    assert.equal(snapshot.watching, true)
    assert.equal(snapshot.visible, true)
    assert.equal(snapshot.focused, true)
    assert.equal(snapshot.beats, 1)
    assert.equal(snapshot.lastBeatAt, snapshot.now)
    assert.equal(snapshot.holdMs, 1_000)
    assert.equal(notifications, 1)

    run.page.clock += 5_000
    store.touch()
    store.beat()
    assert.equal(store.getSnapshot().watching, true, 'touch 之后重新开始计时')
    assert.equal(store.getSnapshot().beats, 2)

    dispose()
    run.page.clock += 5_000
    store.beat()
    assert.equal(notifications, 2, 'disposer 之后不再通知')

    store.dispose()
    run.page.fire('window', 'pointermove')
    store.beat()
    assert.equal(notifications, 2)
  } finally {
    run.stop()
  }
})

// ---------------------------------------------------------------------------
// Connectors: the Feishu reminder row
// ---------------------------------------------------------------------------

test('without connector support the connector section disables and explains why', async () => {
  const run = start()
  try {
    const zh = await open(run)
    assert.deepEqual(zh.sections, ['settings', 'connectors', 'notifications', 'dnd', 'developer'])
    assert.match(zh.text, /连接器/)
    assert.match(zh.text, /飞书提醒/)
    assert.match(zh.text, /通过已授权的飞书连接器再发一份提醒/)
    assert.equal(zh.field('feishuSend').props.disabled, true)
    assert.match(zh.text, /这个 DSH 版本没有连接器，暂时用不了。/)
    assert.equal(zh.field('feishuTarget'), undefined, '没有连接器时不显示接收者输入框')

    run.setLocale('en')
    const en = render(run)
    assert.match(en.text, /Connectors/)
    assert.match(en.text, /Feishu reminders/)
    assert.match(en.text, /This DSH version has no connectors, so this stays off./)
  } finally {
    run.stop()
  }
})

test('with connectors but no Feishu account it asks to install one first', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([{ key: '@deepseek-ai/dsh-wecom', packageName: '@deepseek-ai/dsh-wecom', display: { phase: 'connected' } }])
  const run = start({ connectors })
  try {
    const view = await open(run)
    assert.equal(view.field('feishuSend').props.disabled, true)
    assert.match(view.text, /先去「连接器」安装飞书连接器。/)

    run.setLocale('en')
    assert.match(render(run).text, /Install the Feishu connector in Connectors first./)
  } finally {
    run.stop()
  }
})

test('an account entry without a package name is recognized by feishu in its key', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([{ key: 'feishu:default', display: { phase: 'connected' } }])
  const run = start({ connectors })
  try {
    const view = await open(run)
    assert.equal(view.field('feishuSend').props.disabled, false)
    assert.doesNotMatch(view.text, /先去「连接器」安装飞书连接器。/)
  } finally {
    run.stop()
  }
})

test('the switch disables while the Feishu account is checked and enables when the stream says connected', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([feishuAccount('checking')])
  const run = start({ connectors })
  try {
    const checking = await open(run)
    assert.equal(checking.field('feishuSend').props.disabled, true)
    assert.match(checking.text, /正在检查飞书连接…/)

    run.setLocale('en')
    assert.match(render(run).text, /Checking the Feishu connection…/)
    run.setLocale('zh')

    connectors.push([feishuAccount('connected')])
    await settle()
    const connected = render(run)
    assert.equal(connected.field('feishuSend').props.disabled, false, '流的新一帧解除禁用')
    assert.doesNotMatch(connected.text, /正在检查飞书连接…/, '已连接后检查提示消失')
  } finally {
    run.stop()
  }
})

test('an unauthorized Feishu account disables the switch and a click writes nothing', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([feishuAccount('disconnected')])
  const run = start({ connectors, settings: createSettings({ value: { feishuSend: true } }) })
  try {
    const view = await open(run)
    const control = view.field('feishuSend')
    assert.equal(control.props.disabled, true)
    assert.equal(control.props['aria-checked'], true, '禁用时仍显示当前值')
    assert.match(view.text, /先去「连接器 → 飞书」完成授权。/)
    assert.equal(view.field('feishuTarget'), undefined, '未授权时不显示接收者输入框')

    control.props.onClick()
    await settle()
    assert.equal(run.settings.calls.update.length, 0, '禁用态点击不触发服务端写')

    connectors.push([feishuAccount('unavailable')])
    await settle()
    const unavailable = render(run)
    assert.equal(unavailable.field('feishuSend').props.disabled, true, 'unavailable 同样按未授权处理')
    assert.match(unavailable.text, /先去「连接器 → 飞书」完成授权。/)

    run.setLocale('en')
    assert.match(render(run).text, /Authorize Feishu in Connectors first./)
  } finally {
    run.stop()
  }
})

test('with Feishu connected the switch writes feishuSend at the current revision and reveals the recipient', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([feishuAccount('connected')])
  const run = start({ connectors })
  try {
    const view = await open(run)
    assert.equal(view.field('feishuSend').props.disabled, false)
    assert.equal(view.field('feishuSend').props['aria-checked'], false)
    assert.equal(view.field('feishuTarget'), undefined, '关闭时不显示接收者')

    view.field('feishuSend').props.onClick()
    await settle()
    assert.deepEqual(run.settings.calls.update, [
      { ns: 'include:dsh-attentive', patch: { feishuSend: true }, expected: 3 },
    ])
    const on = render(run)
    assert.equal(on.field('feishuSend').props['aria-checked'], true, '写入后乐观显示为开')
    assert.notEqual(on.field('feishuTarget'), undefined, '打开后才出现接收者输入框')

    on.field('feishuSend').props.onClick()
    await settle()
    assert.deepEqual(run.settings.calls.update[1], {
      ns: 'include:dsh-attentive',
      patch: { feishuSend: false },
      expected: 4,
    })
    assert.equal(render(run).field('feishuTarget'), undefined, '关闭后接收者行消失')
  } finally {
    run.stop()
  }
})

test('the recipient input saves on blur or Enter and the placeholder names the signed-in user', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([feishuAccount('connected')])
  const run = start({ connectors, settings: createSettings({ value: { feishuSend: true } }) })
  try {
    let view = await open(run)
    let input = view.field('feishuTarget')
    assert.equal(input.props.type, 'text')
    assert.match(input.props.placeholder, /留空 = 发给我自己（林小满）/)

    input.props.onChange({ target: { value: 'oc_123' } })
    view = render(run)
    assert.equal(run.settings.calls.update.length, 0, '逐字输入不写盘')
    view.field('feishuTarget').props.onBlur()
    await settle()
    assert.deepEqual(run.settings.calls.update, [
      { ns: 'include:dsh-attentive', patch: { feishuTarget: 'oc_123' }, expected: 3 },
    ])

    view = render(run)
    input = view.field('feishuTarget')
    assert.equal(input.props.value, 'oc_123', '写盘后显示已保存的值')
    input.props.onChange({ target: { value: 'oc_456' } })
    view = render(run)
    view.field('feishuTarget').props.onKeyDown({ key: 'Enter' })
    await settle()
    assert.deepEqual(run.settings.calls.update[1], {
      ns: 'include:dsh-attentive',
      patch: { feishuTarget: 'oc_456' },
      expected: 4,
    })
  } finally {
    run.stop()
  }
})

test('the placeholder falls back to the signed-in account when the name is unavailable', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([feishuAccount('connected', { detail: { zh: '已连接。', en: 'Connected.' } })])
  const run = start({ connectors, settings: createSettings({ value: { feishuSend: true } }) })
  try {
    const view = await open(run)
    assert.match(view.field('feishuTarget').props.placeholder, /当前登录账号/)

    run.setLocale('en')
    assert.match(render(run).field('feishuTarget').props.placeholder, /the signed-in account/)
  } finally {
    run.stop()
  }
})

test('unmounting and the ctx.effect cleanup both abort the account stream', async () => {
  const unmounted = createConnectorAccounts()
  unmounted.push([feishuAccount('connected')])
  const first = start({ connectors: unmounted })
  try {
    await open(first)
    assert.equal(unmounted.calls.watch.length, 1)
    assert.equal(unmounted.signals[0].aborted, false)
    first.react.unmount()
    assert.equal(unmounted.signals[0].aborted, true, '组件卸载断流')
  } finally {
    first.stop()
  }

  const disposed = createConnectorAccounts()
  disposed.push([feishuAccount('connected')])
  const second = start({ connectors: disposed })
  try {
    await open(second)
    assert.equal(disposed.signals[0].aborted, false)
    second.dispose()
    assert.equal(disposed.signals[0].aborted, true, 'ctx.effect disposer 断流')
  } finally {
    second.stop()
  }
})

test('an account stream error leaves the panel usable and the state unauthorized', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([feishuAccount('checking')])
  const run = start({ connectors })
  try {
    await open(run)
    connectors.fail(new Error('connector accounts stream failed'))
    await settle()

    const view = render(run)
    assert.equal(view.field('feishuSend').props.disabled, true)
    assert.match(view.text, /先去「连接器 → 飞书」完成授权。/)

    run.react.unmount()
    const remounted = render(run)
    assert.notEqual(remounted.tree, null)
    assert.equal(connectors.calls.watch.length, 2, '下次挂载重试探测')
  } finally {
    run.stop()
  }
})

test('an account stream with no first frame for five seconds counts as unauthorized and retries next mount', async () => {
  const connectors = createConnectorAccounts()
  const run = start({ connectors })
  try {
    const view = await open(run)
    assert.equal(view.field('feishuSend').props.disabled, true)
    assert.match(view.text, /正在检查飞书连接…/, '第一帧之前按检查中处理')
    const guard = run.page.timeouts.find(entry => entry.delay === 5_000)
    assert.notEqual(guard, undefined, '首帧超时计时器已挂上')

    guard.callback()
    await settle()
    const timedOut = render(run)
    assert.match(timedOut.text, /先去「连接器 → 飞书」完成授权。/)
    assert.equal(timedOut.field('feishuSend').props.disabled, true)

    run.react.unmount()
    render(run)
    assert.equal(connectors.calls.watch.length, 2, '下次挂载重新探测')
  } finally {
    run.stop()
  }
})

test('a settings schema missing a field disables the Feishu row and says this version does not support it', async () => {
  for (const missing of ['feishuSend', 'feishuTarget']) {
    const fields = { ...SCHEMA_FIELDS }
    delete fields[missing]
    const connectors = createConnectorAccounts()
    connectors.push([feishuAccount('connected')])
    const run = start({ connectors, settings: createSettings({ fields }) })
    try {
      const view = await open(run)
      assert.equal(view.field('feishuSend').props.disabled, true, `缺 ${missing} 时禁用`)
      assert.match(view.text, /当前版本不支持/)
      assert.equal(view.field('feishuTarget'), undefined, '不支持时不显示接收者输入框')

      run.setLocale('en')
      assert.match(render(run).text, /This version does not support it./)
    } finally {
      run.stop()
    }
  }
})

test('the connector namespace also works when exposed through ctx.get', async () => {
  const connectors = createConnectorAccounts()
  connectors.push([feishuAccount('connected')])
  const run = start({ connectors, connectorsRemote: 'get' })
  try {
    const view = await open(run)
    assert.equal(view.field('feishuSend').props.disabled, false)
  } finally {
    run.stop()
  }
})
