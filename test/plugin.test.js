import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { activate } from '../dist/index.js'

/**
 * Run `apply` against a stub context that records listeners, then let the
 * plugin spawn real child processes — a harmless `true` stands in for
 * notify-send and the audio player, so the test proves the wiring and the
 * argument handling without popping a popup or making noise.
 *
 * The fixture pins `language: 'zh'` so the plugin's own sentences do not depend
 * on the machine's `LANG`; a test that is about the language passes its own
 * value (and, for the automatic path, the DSH services below).
 *
 * Chinese text appears only where a test verifies the plugin's zh copy or an
 * explicit language choice; the general input fixtures are English.
 *
 * `claiming` registers a waterfall answerer that claims the request, before the
 * plugin is activated: DSH's Web app does exactly that through its Remote
 * bridges, and a passive observer must still see the request.
 */
function harness(
  config,
  { agents = [], sessionStatus, sessionTitle, settings, clientModules, connector, backend, claiming } = {},
) {
  const log = join(mkdtempSync(join(tmpdir(), 'dsh-attentive-apply-')), 'debug.log')
  const listeners = new Map()
  const disposers = []
  const tools = new Map()
  const guards = []
  const live = []
  const sections = new Map()
  const contexts = new Map()
  /** Every `settings.configure` call, so a test can assert the page policy. */
  const settingsCalls = []
  // Only a stub that already implements `configure` is wrapped, so a plain
  // `describe` stub still exercises the plugin's optional-service path.
  const settingsService = settings === undefined || typeof settings.configure !== 'function'
    ? settings
    : {
      ...settings,
      configure(presentation, owner) {
        settingsCalls.push({ presentation, owner })
        return settings.configure(presentation, owner)
      },
    }
  const services = { sessionStatus, sessionTitle, settings: settingsService, clientModules }
  const fiber = {}
  const ctx = {
    fiber,
    effect(register) {
      // A Cordis effect may return nothing; only a disposer is kept.
      const dispose = register()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    on(event, callback, options = {}) {
      // Effective order, as Cordis keeps it: `prepend` puts the listener ahead
      // of the ones already registered.
      const list = listeners.get(event) ?? []
      if (options?.prepend === true) list.unshift(callback)
      else list.push(callback)
      listeners.set(event, list)
    },
    get(name) {
      return services[name]
    },
    inject(deps, callback) {
      // Cordis leaves a child plugin pending while a required service is
      // missing: the callback never runs and the parent keeps working.
      if (deps.some((name) => services[name] === undefined)) return
      const child = {
        effect(register) {
          const dispose = register()
          if (typeof dispose === 'function') disposers.push(dispose)
        },
        on: ctx.on,
        get: ctx.get,
        fiber: {},
        tools: ctx.tools,
        agents: ctx.agents,
        systemPrompt: ctx.systemPrompt,
        settings: services.settings,
      }
      callback(child)
    },
    agents: { list: () => live },
    systemPrompt: {
      section(definition) {
        sections.set(definition.name, definition)
        return () => sections.delete(definition.name)
      },
      context(definition) {
        contexts.set(definition.name, definition)
        return () => contexts.delete(definition.name)
      },
    },
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
      guard(predicate) {
        guards.push(predicate)
        return () => {}
      },
    },
  }
  live.push(...agents)
  // A claiming answerer registered before the plugin, the way DSH's forwarded
  // Remote waterfall is. It never calls `next()`, so a listener behind it never
  // runs; the plugin must be ahead of it.
  for (const [event, outcome] of Object.entries(claiming ?? {})) {
    ctx.on(event, () => Promise.resolve(outcome))
  }
  const deps = {}
  if (connector !== undefined) deps.connector = connector
  if (backend !== undefined) deps.backend = backend
  activate(
    ctx,
    { command: 'true', player: 'true', enabled: true, debugLog: log, language: 'zh', ...config },
    deps,
  )
  return {
    log,
    tools,
    guards,
    live,
    sections,
    contexts,
    fiber,
    settingsCalls,
    emit: (event, ...args) => {
      for (const callback of listeners.get(event) ?? []) callback(...args)
    },
    /**
     * Run one Cordis-style waterfall: listeners in effective order, each given
     * `next()`; a listener that never calls it ends the chain.
     */
    waterfall(event, request, inner) {
      const callbacks = [...(listeners.get(event) ?? [])]
      const dispatch = () => {
        const callback = callbacks.shift()
        if (callback === undefined) return inner()
        let called = false
        const next = () => {
          if (called) throw new Error('next() called multiple times')
          called = true
          return dispatch()
        }
        return callback(request, next)
      }
      return dispatch()
    },
    dispose: () => disposers.forEach((dispose) => dispose()),
    read: () => readRecords(log),
  }
}

/** Parse the debug log; a missing file is an empty log. */
function readRecords(log) {
  return existsSync(log)
    ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
    : []
}

/**
 * The debug log without the activation's own `locale` row.
 *
 * Activating the plugin records the language it speaks and the probe behind it;
 * a "nothing was sent" assertion is about notifications, so that one startup
 * line is not part of it.
 */
function notificationRecords(app) {
  return app.read().filter((record) => record.event !== 'locale')
}

/**
 * Wait until every listed event has at least one record, then assert they all
 * arrived.
 *
 * The plugin spawns `notify-send`, the do-not-disturb probe and the player
 * concurrently, and their debug lines land in whatever order those children
 * exit. Waiting for a fixed record count can therefore stop while only a
 * subset is on disk, and a later `records.find(...).file` throws. Wait for the
 * events the test is about, not for a number; a missing event then fails with
 * its name instead of a TypeError in the assertion below.
 */
async function waitForEvents(log, events, budgetMs = 3000) {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    const records = readRecords(log)
    if (events.every((event) => records.some((record) => record.event === event))) return records
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  const records = readRecords(log)
  for (const event of events) {
    assert.ok(records.some((record) => record.event === event), `the debug log never recorded ${event}`)
  }
  return records
}

/**
 * Wait until one record of `event` exists, so a negative assertion made right
 * after it ("and nothing was sent") is not racing the asynchronous log append.
 */
async function waitForEvent(log, event, budgetMs = 3000) {
  return waitForEvents(log, [event], budgetMs)
}

/**
 * Wait until `count` popups were recorded.
 *
 * A count assertion ("exactly one more") otherwise races the asynchronous
 * debug-log append of a child process that has already exited.
 */
async function waitForSends(log, count, budgetMs = 3000) {
  const deadline = Date.now() + budgetMs
  while (Date.now() < deadline) {
    const records = readRecords(log)
    if (records.filter((record) => record.event === 'sent').length >= count) return records
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return readRecords(log)
}

/**
 * A stand-in for the connector channel.
 *
 * `reply` decides what one send reports; every call is kept so a test can check
 * the text and the receiver, and `disposed` proves the activation's teardown
 * owns the channel.
 */
function fakeConnector(reply = () => ({ ok: true, code: 0 })) {
  const calls = []
  const connector = {
    disposed: false,
    calls,
    send(text, target) {
      calls.push({ text, target })
      return Promise.resolve(reply(text, target))
    },
    dispose() {
      connector.disposed = true
    },
  }
  return connector
}

const session = { header: { id: 's1', origin: undefined }, id: 's1' }

/** Wait a little, for the plugin's asynchronous work to reach the debug log. */
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * A mutable stand-in for a volatile Config field.
 *
 * The Host passes such a field to `apply` as an object with `get()` and updates
 * the value behind it in place; the plugin must re-read it for every decision
 * instead of capturing the apply-time value.
 */
function liveRef(initial) {
  const ref = {
    value: initial,
    get: () => ref.value,
    set(next) {
      ref.value = next
    },
  }
  return ref
}

/** A stub do-not-disturb probe: exits 0 and prints `answer`. */
function dndProbe(answer) {
  const path = join(mkdtempSync(join(tmpdir(), 'dsh-attentive-dnd-')), 'probe.sh')
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' '${answer}'\n`)
  chmodSync(path, 0o755)
  return path
}

/**
 * A pushable stand-in for `ctx.sessionStatus`.
 *
 * The plugin treats only `changed` frames as presence heartbeats and ignores
 * the baseline replay, so the test needs to push frames, not pre-load state.
 * The generator counts a frame as consumed after the plugin asks for the next
 * one — that happens after the loop body recorded the heartbeat — which makes
 * `settled()` a deterministic "the plugin has seen it" marker.
 */
function fakeSessionFeed() {
  const queue = []
  let wake
  let pushed = 0
  let consumed = 0
  let follows = 0
  return {
    feed: {
      follow(signal) {
        follows += 1
        return (async function* () {
          yield { type: 'baseline', items: [] }
          while (!signal?.aborted) {
            if (queue.length > 0) {
              const frame = queue.shift()
              yield frame
              consumed += 1
              continue
            }
            await new Promise((resolve) => {
              wake = resolve
              signal?.addEventListener('abort', resolve, { once: true })
            })
            wake = undefined
          }
        })()
      },
    },
    /** How often the plugin subscribed; `watchPresence: false` must be 0. */
    follows: () => follows,
    /** Report that the page is showing `sessionId` right now. */
    push(sessionId) {
      pushed += 1
      queue.push({ type: 'changed', state: { sessionId } })
      wake?.()
    },
    /** Resolve once every pushed frame has been consumed by the plugin. */
    async settled(budgetMs = 1000) {
      const deadline = Date.now() + budgetMs
      while (consumed < pushed && Date.now() < deadline) await settle(5)
      assert.equal(consumed, pushed, 'the plugin consumed every heartbeat frame')
    },
  }
}

test('a completed turn sends a popup and plays the completion cue', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Tidy up the docs' }] } })
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  app.emit('session/event', session, {
    type: 'assistant/message',
    data: { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'Done, 3 files changed.' }] } },
  })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['sent', 'sound-played'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.ok(sent, 'notify-send was spawned')
  assert.equal(sent.title, 'Tidy up the docs', 'the Session title is the headline')
  assert.equal(sent.body, 'Done, 3 files changed.')
  assert.match(sent.icon, /icons\/ok\.png$/)
  assert.equal(sent.code, 0)

  const played = records.find((record) => record.event === 'sound-played')
  assert.ok(played, 'the player was spawned')
  assert.match(played.file, /sounds\/bounce\.ogg$/)
  assert.equal(played.code, 0)
})

test('an approval request uses the attention cue', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  const agent = { id: 's1', session }
  app.emit('approval/request', { agent, toolName: 'bash', displayReason: { zh: '要执行删除' } }, () => Promise.resolve('allowed-once'))
  const records = await waitForEvents(app.log, ['sent', 'sound-played'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Clean up the old logs')
  assert.equal(sent.body, '工具：bash；要执行删除')
  assert.match(sent.icon, /icons\/attention\.png$/)
  const played = records.find((record) => record.event === 'sound-played')
  assert.match(played.file, /sounds\/spring\.ogg$/)
})

test('an approval reaches the observer past a claiming bridge registered first', async () => {
  const app = harness({}, { claiming: { 'approval/request': 'allowed-once' } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  const agent = { id: 's1', session }
  const request = { agent, toolName: 'bash', displayReason: { zh: '要执行删除' } }
  const outcome = await app.waterfall('approval/request', request, () => Promise.resolve('unavailable'))
  assert.equal(outcome, 'allowed-once', 'the claiming answerer still owns the decision')
  const records = await waitForEvents(app.log, ['sent', 'sound-played'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Clean up the old logs')
  assert.equal(sent.body, '工具：bash；要执行删除')
  assert.match(sent.icon, /icons\/attention\.png$/)
})

test('a structured question reaches the observer past a claiming bridge registered first', async () => {
  const app = harness({}, { claiming: { 'user-questions/request': { answers: [] } } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Which desktop should I install?' }] } })
  const agent = { id: 's1', session }
  const request = { agent, questions: [{ id: 'q', question: 'Use plan A or plan B?' }] }
  const outcome = await app.waterfall('user-questions/request', request, () => Promise.resolve({ answers: [] }))
  assert.deepEqual(outcome, { answers: [] }, 'the claiming answerer still owns the decision')
  const records = await waitForEvents(app.log, ['sent', 'sound-played'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Which desktop should I install?')
  assert.equal(sent.body, 'Use plan A or plan B?')
  assert.match(sent.icon, /icons\/attention\.png$/)
})

test('a failed turn is red and uses the falling cue', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Run the tests' }] } })
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 2 } })
  app.emit('session/event', session, {
    type: 'turn/end',
    data: { turn: 2, reason: { kind: 'error', error: { message: 'tool crashed' } } },
  })
  const records = await waitForEvents(app.log, ['sent', 'sound-played'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Run the tests')
  assert.equal(sent.body, 'tool crashed')
  assert.match(sent.icon, /icons\/error\.png$/)
  const played = records.find((record) => record.event === 'sound-played')
  assert.match(played.file, /sounds\/fail\.ogg$/)
})

test('subagent turns stay silent by default', async () => {
  const app = harness({})
  const child = { header: { id: 'c1', origin: 'subagent' }, id: 'c1' }
  app.emit('session/event', child, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.deepEqual(notificationRecords(app), [])
  app.dispose()
})

test('disabling the plugin silences popups and cues', async () => {
  const app = harness({ enabled: false })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.deepEqual(notificationRecords(app), [])
  app.dispose()
})

test('do-not-disturb suppresses the whole reminder', async () => {
  const app = harness({ dndCommand: dndProbe('true') })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'dnd-skipped')
  app.dispose()

  assert.equal(records.find((record) => record.event === 'dnd-skipped').outcome, null)
  assert.equal(records.some((record) => record.event === 'sent'), false, 'no popup')
  assert.equal(records.some((record) => record.event === 'sound-played'), false, 'no cue')
})

test('do-not-disturb off delivers the reminder as usual', async () => {
  const app = harness({ dndCommand: dndProbe('false') })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['sent', 'sound-played'])
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'))
  assert.ok(records.some((record) => record.event === 'sound-played'))
})

test('a missing do-not-disturb probe fails open and still plays', async () => {
  const app = harness({ dndCommand: '/nonexistent/dnd-probe' })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 5, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['dnd-probe-failed', 'sound-played'])
  app.dispose()

  assert.ok(records.some((record) => record.event === 'dnd-probe-failed'))
  assert.ok(records.some((record) => record.event === 'sent'))
  assert.ok(records.some((record) => record.event === 'sound-played'))
})

test('respectDnd false skips probing entirely', async () => {
  const app = harness({ respectDnd: false, dndCommand: dndProbe('true') })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 6, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['sent', 'sound-played'])
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sound-played'), 'sound plays even if DND says on')
  assert.equal(records.some((record) => record.event === 'sound-skipped'), false)
})

test('a blocked turn stays silent under do-not-disturb by default', async () => {
  const app = harness({ dndCommand: dndProbe('true') })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 7, reason: { kind: 'blocked' } } })
  const records = await waitForEvent(app.log, 'dnd-skipped')
  app.dispose()

  assert.equal(records.find((record) => record.event === 'dnd-skipped').outcome, 'blocked')
  assert.equal(records.some((record) => record.event === 'sent'), false)
})

test('the blocked exception lets a blocked turn through do-not-disturb', async () => {
  const app = harness({ dndCommand: dndProbe('true'), dndNotifyBlocked: true })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 8, reason: { kind: 'blocked' } } })
  const records = await waitForEvents(app.log, ['dnd-bypassed', 'sent', 'sound-played'])
  app.dispose()

  assert.equal(records.find((record) => record.event === 'dnd-bypassed').outcome, 'blocked')
  assert.equal(records.find((record) => record.event === 'sent').body, '需要你的输入才能继续')
  assert.match(records.find((record) => record.event === 'sound-played').file, /sounds\/spring\.ogg$/)
})

test('the blocked exception leaves a failed turn suppressed', async () => {
  const app = harness({ dndCommand: dndProbe('true'), dndNotifyBlocked: true })
  app.emit('session/event', session, {
    type: 'turn/end',
    data: { turn: 9, reason: { kind: 'error', error: { message: 'tool crashed' } } },
  })
  const records = await waitForEvent(app.log, 'dnd-skipped')
  app.dispose()

  assert.equal(records.find((record) => record.event === 'dnd-skipped').outcome, 'error')
  assert.equal(records.some((record) => record.event === 'sent'), false)
})

test('the error exception lets a failed turn through do-not-disturb', async () => {
  const app = harness({ dndCommand: dndProbe('true'), dndNotifyError: true })
  app.emit('session/event', session, {
    type: 'turn/end',
    data: { turn: 10, reason: { kind: 'error', error: { message: 'tool crashed' } } },
  })
  const records = await waitForEvents(app.log, ['dnd-bypassed', 'sent', 'sound-played'])
  app.dispose()

  assert.equal(records.find((record) => record.event === 'dnd-bypassed').outcome, 'error')
  assert.equal(records.find((record) => record.event === 'sent').body, 'tool crashed')
  assert.match(records.find((record) => record.event === 'sound-played').file, /sounds\/fail\.ogg$/)
})

test('a truncated turn is not covered by the blocked exception', async () => {
  const app = harness({ dndCommand: dndProbe('true'), dndNotifyBlocked: true })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 11, reason: { kind: 'max-tokens' } } })
  const records = await waitForEvent(app.log, 'dnd-skipped')
  app.dispose()

  assert.equal(records.find((record) => record.event === 'dnd-skipped').outcome, null)
  assert.equal(records.some((record) => record.event === 'sent'), false)
})

test('the do-not-disturb exceptions are read live', async () => {
  const dndNotifyError = liveRef(false)
  const app = harness({ dndCommand: dndProbe('true'), dndNotifyError })
  app.emit('session/event', session, {
    type: 'turn/end',
    data: { turn: 12, reason: { kind: 'error', error: { message: 'first failure' } } },
  })
  const suppressed = await waitForEvent(app.log, 'dnd-skipped')
  assert.equal(suppressed.some((record) => record.event === 'sent'), false)

  dndNotifyError.set(true)
  app.emit('session/event', session, {
    type: 'turn/end',
    data: { turn: 13, reason: { kind: 'error', error: { message: 'second failure' } } },
  })
  const records = await waitForEvents(app.log, ['dnd-bypassed', 'sent'])
  app.dispose()

  assert.equal(records.filter((record) => record.event === 'sent').length, 1, 'only the second error came through')
})

test('approval requests follow the blocked exception', async () => {
  const app = harness({ dndCommand: dndProbe('true'), dndNotifyBlocked: true })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  const agent = { id: 's1', session }
  app.emit('approval/request', { agent, toolName: 'bash', displayReason: { zh: '要执行删除' } }, () => Promise.resolve('allowed-once'))
  const records = await waitForEvents(app.log, ['dnd-bypassed', 'sent', 'sound-played'])
  app.dispose()

  assert.equal(records.find((record) => record.event === 'dnd-bypassed').outcome, 'blocked')
  assert.equal(records.find((record) => record.event === 'sent').body, '工具：bash；要执行删除')
})

test('approval requests stay silent under do-not-disturb by default', async () => {
  const app = harness({ dndCommand: dndProbe('true') })
  const agent = { id: 's1', session }
  app.emit('approval/request', { agent, toolName: 'bash', displayReason: { zh: '要执行删除' } }, () => Promise.resolve('allowed-once'))
  const records = await waitForEvent(app.log, 'dnd-skipped')
  app.dispose()

  assert.equal(records.find((record) => record.event === 'dnd-skipped').outcome, 'blocked')
  assert.equal(records.some((record) => record.event === 'sent'), false)
})

test('a queued message on a blocked turn keeps the blocked exception', async () => {
  const app = harness({ dndCommand: dndProbe('true'), dndNotifyBlocked: true })
  const tool = app.tools.get('notify')
  await tool.execute({ title: 'Approve the deploy' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 12, reason: { kind: 'blocked' } } })
  const records = await waitForEvents(app.log, ['dnd-bypassed', 'sent'])
  app.dispose()

  assert.equal(records.find((record) => record.event === 'sent').title, 'Approve the deploy')
})

test('do-not-disturb withholds the Feishu copy too', async () => {
  const connector = fakeConnector()
  const app = harness({ dndCommand: dndProbe('true'), feishuSend: true }, { connector })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 13, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'dnd-skipped')
  app.dispose()

  assert.equal(connector.calls.length, 0, 'the connector is not called')
  assert.equal(records.some((record) => String(record.event).startsWith('connector-')), false)
})

test('a bypassed error also reaches the Feishu copy', async () => {
  const connector = fakeConnector()
  const app = harness({ dndCommand: dndProbe('true'), feishuSend: true, dndNotifyError: true }, { connector })
  app.emit('session/event', session, {
    type: 'turn/end',
    data: { turn: 14, reason: { kind: 'error', error: { message: 'tool crashed' } } },
  })
  await waitForEvents(app.log, ['dnd-bypassed', 'sent', 'connector-sent'])
  app.dispose()

  assert.equal(connector.calls.length, 1)
  assert.match(connector.calls[0].text, /tool crashed/)
})

test('the notify tool queues its text and sends it at turn end', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')
  assert.ok(tool, 'the tool is registered')
  assert.match(tool.description, /one short sentence/, 'the description asks for a short body')
  assert.match(tool.description, /replaces the previous one/, 'the description states the repeat-call rule')
  assert.match(tool.parameters.properties.body.description, /next action or the result/)
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 21 } })

  const value = await tool.execute(
    { title: 'Build passed', body: '## Summary\n**All** 8 packages built', level: 'success' },
    { agent: { id: 's1' } },
  )
  assert.equal(value.queued, true)
  await settle(60)
  assert.deepEqual(notificationRecords(app), [], 'nothing is shown while the turn runs')

  app.emit('session/event', session, { type: 'turn/end', data: { turn: 21, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['queued-send', 'sent', 'sound-played'])
  app.dispose()

  assert.ok(records.some((record) => record.event === 'queued-send'))
  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Build passed')
  assert.equal(sent.body, 'Summary All 8 packages built')
  assert.doesNotMatch(sent.body, /[#*`]/)
  assert.match(sent.icon, /icons\/ok\.png$/)
  assert.match(records.find((record) => record.event === 'sound-played').file, /sounds\/bounce\.ogg$/)
})

test('the notify tool honours level, sound and required arguments', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')

  await tool.execute({ title: 'Build failed', body: 'tsc exited 2', level: 'error', sound: false }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 22, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['queued-send', 'sent'])
  const sent = records.find((record) => record.event === 'sent')
  assert.match(sent.icon, /icons\/error\.png$/)
  assert.equal(records.some((record) => record.event === 'sound-played'), false, 'sound: false stays silent')

  await assert.rejects(() => tool.execute({ title: 'x'.repeat(121) }, {}), /at most 120 characters/)
  app.dispose()
})

test('a queued message replaces the fallback, so the user is told once', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 7 } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Rebuild the index' }] } })
  await tool.execute({ title: 'Index rebuilt', body: '4210 files total' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done' }] } } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 7, reason: { kind: 'completed' } } })
  await waitForEvents(app.log, ['queued-send', 'sent', 'sound-played'])
  await settle(80)
  const records = app.read()
  app.dispose()

  const sent = records.filter((record) => record.event === 'sent')
  assert.equal(sent.length, 1, 'the user is told once')
  assert.equal(sent[0].title, 'Index rebuilt', 'the lead text wins over the automatic notice')
  assert.equal(sent[0].body, '4210 files total')
})

/** The transcript line one tool result renders; agent-facing text is English-only. */
function receipt(tool, value) {
  return tool.output.render({}, value)[0].text
}

test('a repeat call replaces the earlier reminder and reports the call count', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')
  assert.match(tool.description, /Only one decision is kept per turn/)
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 30 } })
  const first = await tool.execute({ title: '第一次', body: '甲' }, { agent: { id: 's1' } })
  assert.equal(first.call, 1, 'the first call is counted')
  assert.equal(first.previous, undefined, 'nothing precedes the first call')
  assert.equal('previous' in first, false, 'the absent field is omitted, not undefined')
  assert.equal(receipt(tool, first), 'Queued: sent when the turn ends (success, with sound)')

  const second = await tool.execute({ title: '第二次', body: '乙' }, { agent: { id: 's1' } })
  assert.equal(second.call, 2)
  assert.deepEqual(second.previous, { skip: false, title: '第一次', body: '甲' })
  const line = receipt(tool, second)
  assert.match(line, /This is call 2 in this turn/)
  assert.match(line, /previous title: “第一次”, previous body: “甲”/)

  app.emit('session/event', session, { type: 'turn/end', data: { turn: 30, reason: { kind: 'completed' } } })
  await waitForEvents(app.log, ['queued-send', 'sent'])
  const sent = app.read().filter((record) => record.event === 'sent')
  app.dispose()
  assert.equal(sent.length, 1, 'only one popup is sent')
  assert.equal(sent[0].title, '第二次')
  assert.equal(sent[0].body, '乙')
})

test('a skip after a message clears the turn and names the replaced message', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 31 } })
  await tool.execute({ title: '先提醒', body: '这条会被撤掉' }, { agent: { id: 's1' } })

  const value = await tool.execute({ skip: true }, { agent: { id: 's1' } })
  assert.equal(value.call, 2)
  assert.deepEqual(value.previous, { skip: false, title: '先提醒', body: '这条会被撤掉' })
  const line = receipt(tool, value)
  assert.match(line, /this skip also clears the previous reminder/)
  assert.match(line, /previous title: “先提醒”, previous body: “这条会被撤掉”/)

  app.emit('session/event', session, { type: 'turn/end', data: { turn: 31, reason: { kind: 'completed' } } })
  await waitForEvent(app.log, 'fallback-skipped')
  await settle(60)
  const sent = app.read().filter((record) => record.event === 'sent')
  app.dispose()
  assert.equal(sent.length, 0, 'the queued skip silences the turn')
})

test('a message after a skip replaces the skip', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 32 } })
  await tool.execute({ skip: true }, { agent: { id: 's1' } })

  const value = await tool.execute({ title: '继续提醒', body: '乙' }, { agent: { id: 's1' } })
  assert.equal(value.call, 2)
  assert.deepEqual(value.previous, { skip: true, title: '', body: '' })
  assert.match(receipt(tool, value), /replaces the previous decision, which was a skip/)

  app.emit('session/event', session, { type: 'turn/end', data: { turn: 32, reason: { kind: 'completed' } } })
  await waitForEvents(app.log, ['queued-send', 'sent'])
  const sent = app.read().find((record) => record.event === 'sent')
  app.dispose()
  assert.equal(sent.title, '继续提醒')
  assert.equal(sent.body, '乙')
})

test('the notify call count resets with the next turn', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 33 } })
  await tool.execute({ title: '第一轮', body: '甲' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 33, reason: { kind: 'completed' } } })
  await waitForEvents(app.log, ['queued-send', 'sent'])

  app.emit('session/event', session, { type: 'turn/start', data: { turn: 34 } })
  const value = await tool.execute({ title: '第二轮', body: '乙' }, { agent: { id: 's1' } })
  app.dispose()
  assert.equal(value.call, 1, 'the new turn starts again at 1')
  assert.equal(value.previous, undefined)
  assert.equal(receipt(tool, value), 'Queued: sent when the turn ends (success, with sound)')
})

test('a title-only call keeps the turn summary in the body slot', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Rebuild the index' }] } })
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done, 4210 files total' }] } } })
  await app.tools.get('notify').execute({ title: 'Index rebuilt' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 24, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['queued-send', 'sent'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Index rebuilt')
  assert.equal(sent.body, 'Done, 4210 files total', 'the turn summary fills the untouched slot')
})

test('a body-only call keeps the Session title as the headline', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Rebuild the index' }] } })
  await app.tools.get('notify').execute({ body: '4210 files total' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 25, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['queued-send', 'sent'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Rebuild the index')
  assert.equal(sent.body, '4210 files total')
})

test('an empty call fills both slots from the defaults', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Sync the config' }] } })
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Everything installed' }] } } })
  await app.tools.get('notify').execute({}, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 26, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['queued-send', 'sent'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Sync the config')
  assert.equal(sent.body, 'Everything installed')
})

test('a failed turn keeps the lead text but takes the failure cue', async () => {
  const app = harness({})
  await app.tools.get('notify').execute({ title: 'Script finished', body: 'Exit code 2', level: 'success' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 27, reason: { kind: 'error', error: { message: 'oom' } } } })
  const records = await waitForEvents(app.log, ['queued-send', 'sent', 'sound-played'])
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Script finished', 'the lead still wrote the text')
  assert.equal(sent.body, 'Exit code 2')
  assert.match(sent.icon, /icons\/error\.png$/, 'the outcome colours the icon')
  assert.match(records.find((record) => record.event === 'sound-played').file, /sounds\/fail\.ogg$/)
})

test('a structured question carries the question text and the attention cue', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Which desktop should I install?' }] } })
  const agent = { id: 's1', session }
  app.emit(
    'user-questions/request',
    { agent, questions: [{ id: 'q', question: 'Use plan A or plan B?' }] },
    () => Promise.resolve({ answers: [] }),
  )
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Which desktop should I install?')
  assert.equal(sent.body, 'Use plan A or plan B?')
  assert.match(sent.icon, /icons\/attention\.png$/)
})

test('the fallback body is plain text even when the reply is markdown', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Check PTC' }] } })
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '## Verdict\n\n**It works in principle**' }] } } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 8, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Check PTC')
  assert.equal(sent.body, 'Verdict It works in principle')
  assert.doesNotMatch(sent.body, /[#*_`[\]]/, 'the body is plain text')
})

/** A stub agent with the runtime shape the plugin reads: `session` and `ctx.tools`. */
function fakeAgent(id, origin, restricted) {
  return {
    id,
    session: { id, header: { origin } },
    ctx: {
      tools: {
        restrict(filter) {
          restricted.push({ id, filter })
          return () => {}
        },
      },
    },
  }
}

test('members lose the notify tool, the lead keeps it', () => {
  const restricted = []
  const member = fakeAgent('c1', 'subagent', restricted)
  const lead = fakeAgent('s1', undefined, restricted)
  const app = harness({}, { agents: [member, lead] })
  const late = fakeAgent('c2', 'subagent', restricted)
  app.emit('agent/created', { agent: late })
  app.dispose()

  assert.deepEqual(restricted, [
    { id: 'c1', filter: { deny: ['notify'] } },
    { id: 'c2', filter: { deny: ['notify'] } },
  ], 'only delegated agents are masked')
})

test('a stale or inherited call from a member is denied by the guard', () => {
  const app = harness({})
  const guard = app.guards[0]
  assert.ok(guard, 'the guard is registered')
  app.dispose()

  const member = { session: { header: { origin: 'subagent' } } }
  const lead = { session: { header: { origin: undefined } } }
  const denial = guard({ name: 'notify', agent: member })
  assert.equal(denial.info.code, 'NOTIFY_LEAD_ONLY')
  assert.match(denial.reason, /lead agent/)
  assert.equal(guard({ name: 'notify', agent: lead }), undefined)
  assert.equal(guard({ name: 'bash', agent: member }), undefined, 'other tools are untouched')
})

test('the lead can decide not to notify, which also silences the fallback', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')
  const value = await tool.execute({ skip: true }, { agent: { id: 's1' } })
  assert.equal(value.queued, false)
  assert.equal(value.skipped, true)

  app.emit('session/event', session, { type: 'turn/end', data: { turn: 9, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'fallback-skipped')
  app.dispose()

  assert.equal(records.some((record) => record.event === 'sent'), false, 'nothing reaches the user')
  assert.ok(records.some((record) => record.event === 'fallback-skipped'))
})

test('a failed turn still notifies even when the lead asked for silence', async () => {
  const app = harness({})
  const tool = app.tools.get('notify')
  await tool.execute({ skip: true }, { agent: { id: 's1' } })

  app.emit('session/event', session, { type: 'turn/end', data: { turn: 10, reason: { kind: 'error', error: { message: 'oom' } } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.ok(sent, 'failures are the case the model cannot announce itself')
  assert.match(sent.icon, /icons\/error\.png$/)
})

test('leadOnly false restores the old behaviour for delegated sessions', async () => {
  const app = harness({ leadOnly: false })
  const child = { header: { id: 'c9', origin: 'subagent' }, id: 'c9' }
  app.emit('session/event', child, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'))
})

/** A backend whose popup never produced an exit code, as macOS and Windows report a spawn failure. */
function failingBackend() {
  return {
    id: 'linux',
    cueFormat: 'any',
    notify: async () => ({ ok: false, code: null, detail: 'spawn lark-cli ENOENT' }),
    dndEnabled: async () => ({ on: false, probe: 'fake' }),
    playCue: async () => ({ ok: true, code: 0 }),
    dispose() {},
  }
}

test('a popup that never started is logged as failed, not sent', async () => {
  const app = harness({ sound: '' }, { backend: failingBackend() })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Tidy it up' }] } })
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'failed')
  app.dispose()

  assert.ok(records.some(record => record.event === 'failed'), 'a null exit code is a failure')
  assert.equal(records.some(record => record.event === 'sent'), false, 'nothing was delivered')
  const failed = records.find(record => record.event === 'failed')
  assert.equal(failed.title, 'Tidy it up')
  assert.match(failed.error, /ENOENT/)
})

test('the lead gets the standing notify guidance, members do not', () => {
  const app = harness({})
  const section = app.sections.get('dsh-attentive:guidance')
  assert.ok(section, 'the guidance section is registered')
  app.dispose()

  const lead = section.text({ session: { id: 's1', header: { origin: undefined } } })
  assert.match(lead, /## Notifying the user/)
  assert.match(lead, /one desktop popup/)
  assert.equal(section.text({ session: { header: { origin: 'subagent' } } }), '', 'members get no guidance')
  assert.match(section.text({}), /## Notifying the user/, 'a registry-only assembly keeps the text')
})

test('the decision reminder stays until a choice is queued', async () => {
  const app = harness({})
  const context = app.contexts.get('dsh-attentive:decision')
  assert.ok(context, 'the decision context is registered')
  const lead = { id: 's1', header: { origin: undefined } }

  assert.match(context.text({ session: lead }), /Notification decision pending/, 'asked on every request')
  assert.equal(context.text({ session: { header: { origin: 'subagent' } } }), '', 'members are not asked')

  await app.tools.get('notify').execute({ skip: true }, { agent: { id: 's1' } })
  assert.equal(context.text({ session: lead }), '', 'the decision settles')

  app.emit('session/event', session, { type: 'turn/start', data: { turn: 12 } })
  assert.match(context.text({ session: lead }), /Notification decision pending/, 'a new turn asks again')
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '处理中' }] } } })
  assert.equal(context.text({ session: lead }), '', 'request 2 stays quiet')
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '仍在处理' }] } } })
  assert.equal(context.text({ session: lead }), '', 'request 3 stays quiet')
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '还在处理' }] } } })
  assert.equal(context.text({ session: lead }), '', 'request 4 stays quiet')
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '快好了' }] } } })
  assert.match(context.text({ session: lead }), /Notification decision pending/, 'request 5 asks again')
  app.dispose()
})

test('without the tool there is no guidance and no decision reminder', () => {
  const app = harness({ tool: false })
  assert.equal(app.sections.size, 0, 'the standing instruction would name a tool that does not exist')
  assert.equal(app.contexts.size, 0, 'the reminder would ask for a decision it cannot receive')
  assert.equal(app.tools.size, 0, 'the tool is off')
  app.dispose()
})

/*
 * Presence: the Host keeps `lastSeen` from the client's one-second heartbeat
 * (a `changed` frame from `sessionStatus.follow()`), and a heartbeat inside
 * `presenceWindowMs` means "the user is looking at this Session right now".
 */

test('a fresh heartbeat silences the automatic notice', async () => {
  const feed = fakeSessionFeed()
  const app = harness({}, { sessionStatus: feed.feed })
  feed.push('s1')
  await feed.settled()
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 12, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'presence-watching')
  await settle(100)
  app.dispose()

  assert.ok(records.some((record) => record.event === 'presence-watching'), 'the heartbeat was seen')
  assert.equal(app.read().some((record) => record.event === 'sent'), false, 'nothing reaches a user who is watching')
  assert.equal(app.read().some((record) => record.event === 'sound-played'), false, 'and no cue either')
})

test('a fresh heartbeat silences a queued message too', async () => {
  const feed = fakeSessionFeed()
  const app = harness({}, { sessionStatus: feed.feed })
  feed.push('s1')
  await feed.settled()
  await app.tools.get('notify').execute({ title: 'Build complete', body: 'Artifacts generated' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 13, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'presence-watching')
  await settle(100)
  app.dispose()

  assert.ok(records.some((record) => record.event === 'queued-send'), 'the lead text is still consumed')
  assert.ok(records.some((record) => record.event === 'presence-watching'))
  assert.equal(app.read().some((record) => record.event === 'sent'), false, 'a watching user is not interrupted')
})

test('a heartbeat outside the window still notifies', async () => {
  const feed = fakeSessionFeed()
  const app = harness({ presenceWindowMs: 20 }, { sessionStatus: feed.feed })
  feed.push('s1')
  await feed.settled()
  await settle(60)
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 14, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'), 'a stale heartbeat is not presence')
  assert.equal(records.some((record) => record.event === 'presence-watching'), false)
})

test('a heartbeat for another session does not silence this one', async () => {
  const feed = fakeSessionFeed()
  const app = harness({}, { sessionStatus: feed.feed })
  feed.push('s2')
  await feed.settled()
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 15, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'), 'presence is keyed by Session')
  assert.equal(records.some((record) => record.event === 'presence-watching'), false)
})

test('no heartbeat means the user is away, so it notifies', async () => {
  // No `sessionStatus` service at all (headless profile), or a page that never
  // loaded the client half: either way there is no heartbeat.
  const app = harness({})
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 16, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'))
  assert.equal(records.some((record) => record.event === 'presence-watching'), false)
})

test('the baseline replay is not a heartbeat', async () => {
  const feed = fakeSessionFeed()
  const app = harness({}, { sessionStatus: feed.feed })
  // The feed has already yielded its baseline frame; no `changed` frame yet.
  await settle(40)
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 17, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'), 'a replay is not a live sighting')
  assert.equal(records.some((record) => record.event === 'presence-watching'), false)
})

test('a failed or blocked turn speaks even while the user is watching', async () => {
  const cases = [
    ['error', { kind: 'error', error: { message: 'boom' } }, /icons\/error\.png$/, /sounds\/fail\.ogg$/],
    ['blocked', { kind: 'blocked' }, /icons\/attention\.png$/, /sounds\/spring\.ogg$/],
    ['max-tokens', { kind: 'max-tokens' }, /icons\/attention\.png$/, /sounds\/spring\.ogg$/],
  ]
  for (const [label, reason, icon, sound] of cases) {
    const feed = fakeSessionFeed()
    const app = harness({}, { sessionStatus: feed.feed })
    feed.push('s1')
    await feed.settled()
    app.emit('session/event', session, { type: 'turn/end', data: { turn: 18, reason } })
    const records = await waitForEvents(app.log, ['sent', 'sound-played'])
    app.dispose()

    assert.ok(records.some((record) => record.event === 'sent'), `${label} is never silenced by presence`)
    assert.equal(records.some((record) => record.event === 'presence-watching'), false, `${label} bypasses presence`)
    assert.match(records.find((record) => record.event === 'sent').icon, icon, `${label} keeps its icon`)
    assert.match(records.find((record) => record.event === 'sound-played').file, sound, `${label} keeps its cue`)
  }
})

test('a watched approval is silent', async () => {
  const feed = fakeSessionFeed()
  const app = harness({}, { sessionStatus: feed.feed })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  const agent = { id: 's1', session }
  const request = { agent, toolName: 'bash', displayReason: { zh: '要执行删除' } }
  feed.push('s1')
  await feed.settled()
  app.emit('approval/request', request, () => Promise.resolve('allowed-once'))

  const quiet = await waitForEvent(app.log, 'presence-watching')
  await settle(100)
  app.dispose()

  assert.ok(quiet.some((record) => record.event === 'presence-watching'), 'a watched approval stays silent')
  assert.equal(app.read().some((record) => record.event === 'sent'), false)
  assert.equal(app.read().some((record) => record.event === 'sound-played'), false, 'and it plays no cue')
})

test('an approval speaks once the heartbeat stops', async () => {
  const feed = fakeSessionFeed()
  const app = harness({ presenceWindowMs: 30 }, { sessionStatus: feed.feed })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  const agent = { id: 's1', session }
  const request = { agent, toolName: 'bash', displayReason: { zh: '要执行删除' } }
  feed.push('s1')
  await feed.settled()
  await settle(80)
  app.emit('approval/request', request, () => Promise.resolve('allowed-once'))
  await waitForEvent(app.log, 'sent')
  await waitForEvent(app.log, 'sound-played')
  const records = app.read()
  app.dispose()

  const sent = records.filter((record) => record.event === 'sent')
  assert.equal(sent.length, 1, 'a stale heartbeat no longer covers the user')
  assert.equal(records.some((record) => record.event === 'presence-watching'), false)
  assert.match(sent[0].icon, /icons\/attention\.png$/)
  assert.match(records.find((record) => record.event === 'sound-played').file, /sounds\/spring\.ogg$/)
})

test('a watched structured question is silent', async () => {
  const feed = fakeSessionFeed()
  const app = harness({}, { sessionStatus: feed.feed })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Which desktop should I install?' }] } })
  const agent = { id: 's1', session }
  feed.push('s1')
  await feed.settled()
  app.emit(
    'user-questions/request',
    { agent, questions: [{ id: 'q', question: 'Use plan A or plan B?' }] },
    () => Promise.resolve({ answers: [] }),
  )
  const records = await waitForEvent(app.log, 'presence-watching')
  await settle(100)
  app.dispose()

  assert.ok(records.some((record) => record.event === 'presence-watching'))
  assert.equal(app.read().some((record) => record.event === 'sent'), false, 'the question waits quietly on screen')
  assert.equal(app.read().some((record) => record.event === 'sound-played'), false)
})

test('watchPresence false notifies even with a fresh heartbeat', async () => {
  const feed = fakeSessionFeed()
  const app = harness({ watchPresence: false }, { sessionStatus: feed.feed })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 19, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'), 'the master switch turns presence off')
  assert.equal(feed.follows(), 0, 'and the heartbeat feed is never subscribed')
})

test('the headline names the Session so parallel runs are distinguishable', async () => {
  const app = harness({}, { sessionTitle: { get: () => ({ title: 'Fix the notify plugin for dotfiles' }) } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Help me update the plugin' }] } })
  app.emit('session/event', session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'All done' }] } } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 31, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Fix the notify plugin for dotfiles', 'the Session title is the headline')
  assert.equal(sent.body, 'All done')
})

test('a missing Session title falls back to the first prompt', async () => {
  const app = harness({}, { sessionTitle: { get: () => undefined } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Sync the config to another machine' }] } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 32, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Sync the config to another machine')
  assert.equal(sent.body, '')
})

test('a turn that only waits on running workers stays silent', async () => {
  const child = { id: 'c1', status: 'running', session: { header: { parentSession: 's1' } } }
  const app = harness({}, { agents: [child] })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 40, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'fallback-skipped', 1000)
  app.dispose()

  const skipped = records.find((record) => record.event === 'fallback-skipped')
  assert.equal(skipped?.reason, 'children-running')
  assert.equal(records.some((record) => record.event === 'sent'), false, 'nothing finished, so nothing to say')
})

test('a lead message still goes out while its workers run', async () => {
  const child = { id: 'c1', status: 'running', session: { header: { parentSession: 's1' } } }
  const app = harness({}, { agents: [child] })
  await app.tools.get('notify').execute({ title: 'Split into 3 subtasks', body: 'Running in parallel' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 41, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['queued-send', 'sent'], 1000)
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.title, 'Split into 3 subtasks')
  assert.equal(sent.body, 'Running in parallel')
})

/*
 * Plan A: a blocking request is the popup the user acts on, so it drains the
 * queued decision and marks the turn as announced. `turn/end` then stays quiet
 * instead of repeating the same text, unless the lead chose to speak again
 * after the block or the turn failed, blocked or was truncated.
 */

test('an approval carries the queued message, and the turn end does not repeat it', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 50 } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  await app.tools.get('notify').execute({ title: '3 files to delete', body: 'Confirm to continue', level: 'success' }, { agent: { id: 's1' } })
  app.emit(
    'approval/request',
    { agent: { id: 's1', session }, toolName: 'bash', displayReason: { zh: '要执行删除' } },
    () => Promise.resolve('allowed-once'),
  )
  await waitForEvents(app.log, ['sent', 'sound-played'])
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 50, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'fallback-skipped')
  await settle(100)
  app.dispose()

  const sent = records.filter((record) => record.event === 'sent')
  assert.equal(sent.length, 1, 'the block is the only popup')
  assert.equal(sent[0].title, '3 files to delete', 'the lead wrote the headline')
  assert.equal(sent[0].body, 'Confirm to continue', 'and the body')
  assert.match(sent[0].icon, /icons\/attention\.png$/, 'a block is attention, whatever level the lead picked')
  assert.match(records.find((record) => record.event === 'sound-played').file, /sounds\/spring\.ogg$/)
  assert.equal(records.find((record) => record.event === 'fallback-skipped').reason, 'announced')
})

test('an approval without a queued message still silences the turn-end fallback', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 51 } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  app.emit(
    'approval/request',
    { agent: { id: 's1', session }, toolName: 'bash', displayReason: { zh: '要执行删除' } },
    () => Promise.resolve('allowed-once'),
  )
  await waitForEvent(app.log, 'sent')
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 51, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'fallback-skipped')
  await settle(100)
  app.dispose()

  const sent = records.filter((record) => record.event === 'sent')
  assert.equal(sent.length, 1, 'the user heard the block and nothing else')
  assert.equal(sent[0].body, '工具：bash；要执行删除', 'the blocking default body')
  assert.equal(records.find((record) => record.event === 'fallback-skipped').reason, 'announced')
})

test('a decision written after the block is still sent at turn end', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 52 } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  app.emit(
    'approval/request',
    { agent: { id: 's1', session }, toolName: 'bash', displayReason: { zh: '要执行删除' } },
    () => Promise.resolve('allowed-once'),
  )
  await waitForEvent(app.log, 'sent')
  await app.tools.get('notify').execute({ title: 'Deletion complete', body: '3 files total' }, { agent: { id: 's1' } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 52, reason: { kind: 'completed' } } })
  const records = await waitForSends(app.log, 2)
  await settle(100)
  app.dispose()

  const sent = records.filter((record) => record.event === 'sent')
  assert.equal(sent.length, 2, 'the block, then the lead speaking again')
  assert.equal(sent[1].title, 'Deletion complete')
  assert.equal(sent[1].body, '3 files total')
  assert.match(sent[1].icon, /icons\/ok\.png$/, 'the new decision keeps its own level')
})

test('a failure after the block still speaks', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 53 } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  app.emit(
    'approval/request',
    { agent: { id: 's1', session }, toolName: 'bash', displayReason: { zh: '要执行删除' } },
    () => Promise.resolve('allowed-once'),
  )
  await waitForEvent(app.log, 'sent')
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 53, reason: { kind: 'error', error: { message: 'oom' } } } })
  const records = await waitForSends(app.log, 2)
  await settle(100)
  app.dispose()

  const sent = records.filter((record) => record.event === 'sent')
  assert.equal(sent.length, 2, 'a failure is never suppressed by an earlier popup')
  assert.equal(sent[1].body, 'oom')
  assert.match(sent[1].icon, /icons\/error\.png$/)
  assert.equal(records.some((record) => record.event === 'fallback-skipped'), false)
})

test('the decision reminder stops once the block already told the user', async () => {
  const app = harness({})
  const context = app.contexts.get('dsh-attentive:decision')
  const lead = { id: 's1', header: { origin: undefined } }
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 54 } })
  assert.match(context.text({ session: lead }), /Notification decision pending/, 'asked before the user is told')
  app.emit(
    'approval/request',
    { agent: { id: 's1', session }, toolName: 'bash', displayReason: { zh: '要执行删除' } },
    () => Promise.resolve('allowed-once'),
  )
  await waitForEvent(app.log, 'sent')
  assert.equal(context.text({ session: lead }), '', 'the user was told, so the reminder stops')
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 54, reason: { kind: 'completed' } } })
  assert.match(context.text({ session: lead }), /Notification decision pending/, 'a new turn asks again')
  app.dispose()
})

test('a silent decision never silences a block', async () => {
  const app = harness({})
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 55 } })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Clean up the old logs' }] } })
  await app.tools.get('notify').execute({ skip: true }, { agent: { id: 's1' } })
  app.emit(
    'approval/request',
    { agent: { id: 's1', session }, toolName: 'bash', displayReason: { zh: '要执行删除' } },
    () => Promise.resolve('allowed-once'),
  )
  const records = await waitForEvent(app.log, 'sent')
  await settle(100)
  app.dispose()

  const sent = records.filter((record) => record.event === 'sent')
  assert.equal(sent.length, 1, 'a block cannot be silent')
  assert.equal(sent[0].body, '工具：bash；要执行删除', 'the blocking default body replaces the discarded silence')
})

/*
 * The language the plugin speaks: the activation's own record names the probe
 * that decided it, and the automatic path follows DSH's stored preference.
 */

test('a blocked turn speaks English when the setting asks for it', async () => {
  const app = harness({ language: 'en' })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 56, reason: { kind: 'blocked' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  const sent = records.find((record) => record.event === 'sent')
  assert.equal(sent.body, 'Waiting for your input to continue')
  assert.match(sent.icon, /icons\/attention\.png$/, 'the language does not change the icon')
  const row = records.find((record) => record.event === 'locale')
  assert.equal(row?.locale, 'en', 'the activation recorded the language it speaks')
  assert.equal(row?.source, 'none', 'a bare fixture has no DSH preference to read')
})

test('auto follows the DSH preference published in the client module graph', async () => {
  const clientModules = {
    graph: () => ({ entries: [{ id: '@deepseek-ai/dsh-client-locale', config: { preference: 'zh' } }] }),
  }
  const app = harness({ language: 'auto' }, { clientModules })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 57, reason: { kind: 'blocked' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.equal(records.find((record) => record.event === 'sent').body, '需要你的输入才能继续')
  const row = records.find((record) => record.event === 'locale')
  assert.equal(row?.locale, 'zh')
  assert.equal(row?.source, 'client-modules')
})

test('auto falls back to the stored settings preference', async () => {
  const settings = { describe: () => [{ ns: 'locale', value: { preference: 'zh' } }] }
  const app = harness({ language: 'auto' }, { settings })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 58, reason: { kind: 'blocked' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.equal(records.find((record) => record.event === 'sent').body, '需要你的输入才能继续')
  assert.equal(records.find((record) => record.event === 'locale')?.source, 'settings')
})

/*
 * Settings: the automatic form is off, the plugin page draws itself, and a
 * volatile field written after activation applies to the next decision without
 * a plugin reload. `liveRef` stands in for the Host's in-place reference.
 */

test('the automatic settings form is switched off for this plugin instance', () => {
  const app = harness({}, {
    settings: {
      describe: () => [],
      configure(presentation, owner) {
        return () => {}
      },
    },
  })
  app.dispose()

  assert.equal(app.settingsCalls.length, 1, 'the page policy is registered once')
  assert.deepEqual(app.settingsCalls[0].presentation, { auto: false })
  assert.equal(app.settingsCalls[0].owner, app.fiber, 'the policy belongs to the plugin instance, not the child')
})

test('activation without a usable settings service still works', () => {
  for (const settings of [undefined, { describe: () => [] }]) {
    const app = harness({}, { settings })
    assert.ok(app.tools.get('notify'), 'the notify tool is registered')
    assert.ok(app.sections.get('dsh-attentive:guidance'), 'the guidance section is registered')
    assert.deepEqual(app.settingsCalls, [], 'there is no configure() to call')
    app.dispose()
  }
})

test('a presence window change applies without a reload', async () => {
  const feed = fakeSessionFeed()
  const window = liveRef(1500)
  const app = harness({ presenceWindowMs: window }, { sessionStatus: feed.feed })
  feed.push('s1')
  await feed.settled()
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 60, reason: { kind: 'completed' } } })
  const quiet = await waitForEvent(app.log, 'presence-watching')
  await settle(80)
  assert.equal(quiet.some((record) => record.event === 'sent'), false, 'the fresh heartbeat silences the first turn')

  window.set(20)
  await settle(60)
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 61, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.equal(records.filter((record) => record.event === 'sent').length, 1, 'the shortened window lets the next turn through')
})

test('an outcome switch changed after activation applies to the next turn', async () => {
  const notifyOnError = liveRef(true)
  const app = harness({ notifyOnError })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 62, reason: { kind: 'error', error: { message: 'first' } } } })
  const first = await waitForEvents(app.log, ['sent', 'sound-played'])
  assert.equal(first.filter((record) => record.event === 'sent').length, 1)

  notifyOnError.set(false)
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 63, reason: { kind: 'error', error: { message: 'second' } } } })
  await settle(300)
  const records = app.read()
  app.dispose()

  assert.equal(records.filter((record) => record.event === 'sent').length, 1, 'the disabled outcome stays silent')
  assert.equal(records.filter((record) => record.event === 'sound-played').length, 1, 'and plays no cue')
})

test('an approval notice follows the live attention switch', async () => {
  const notifyOnAttention = liveRef(true)
  const app = harness({ notifyOnAttention })
  const request = { agent: { id: 's1', session }, toolName: 'bash', displayReason: { zh: '要执行删除' } }
  app.emit('approval/request', request, () => Promise.resolve('allowed-once'))
  const first = await waitForEvent(app.log, 'sent')
  assert.equal(first.filter((record) => record.event === 'sent').length, 1)

  notifyOnAttention.set(false)
  app.emit('approval/request', request, () => Promise.resolve('allowed-once'))
  await settle(300)
  const records = app.read()
  app.dispose()

  assert.equal(records.filter((record) => record.event === 'sent').length, 1, 'the second request stays quiet')
})

test('a language change applies to the next blocked turn', async () => {
  const language = liveRef('zh')
  const app = harness({ language })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 64, reason: { kind: 'blocked' } } })
  const first = await waitForEvent(app.log, 'sent')
  assert.equal(first.find((record) => record.event === 'sent').body, '需要你的输入才能继续')

  language.set('en')
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 65, reason: { kind: 'blocked' } } })
  const records = await waitForSends(app.log, 2)
  await settle(80)
  app.dispose()

  const sent = records.filter((record) => record.event === 'sent')
  assert.equal(sent.length, 2)
  assert.equal(sent[1].body, 'Waiting for your input to continue', 'the next popup speaks the new language')
})

test('a volume change reaches the player on the next delivery', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-attentive-player-'))
  const argvFile = join(dir, 'argv.txt')
  // A fake `paplay` on PATH: the known player name is what makes the backend
  // build a volume flag, and the script records the argv it received.
  const player = join(dir, 'paplay')
  writeFileSync(player, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${argvFile}'\n`)
  chmodSync(player, 0o755)
  const previousPath = process.env.PATH
  process.env.PATH = `${dir}:${previousPath ?? ''}`
  let app
  try {
    const volume = liveRef(0.85)
    app = harness({ player: 'paplay', volume })
    app.emit('session/event', session, { type: 'turn/end', data: { turn: 66, reason: { kind: 'completed' } } })
    await waitForEvents(app.log, ['sent', 'sound-played'])

    volume.set(0.5)
    app.emit('session/event', session, { type: 'turn/end', data: { turn: 67, reason: { kind: 'completed' } } })
    await waitForSends(app.log, 2)
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      if (app.read().filter((record) => record.event === 'sound-played').length >= 2) break
      await settle(25)
    }
    const argv = readFileSync(argvFile, 'utf8').trim().split('\n')
    assert.ok(argv.includes('--volume=55706'), 'the first cue used the default 85%')
    assert.ok(argv.includes('--volume=32768'), 'the second cue used the new 50%')
  } finally {
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
    app?.dispose()
  }
})

test('the global sound switch silences cues live but keeps the popup', async () => {
  const soundEnabled = liveRef(true)
  const app = harness({ soundEnabled })
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 68 } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 68, reason: { kind: 'completed' } } })
  const first = await waitForEvents(app.log, ['sent', 'sound-played'])
  assert.equal(first.filter((record) => record.event === 'sent').length, 1)

  soundEnabled.set(false)
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 69 } })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 69, reason: { kind: 'completed' } } })
  // The muted branch records `sound-skipped` after the DND probe, and the log
  // append is asynchronous, so wait for the second `sent` rather than racing it.
  const records = await waitForSends(app.log, 2)
  app.dispose()

  assert.equal(records.filter((record) => record.event === 'sent').length, 2, 'the popup still goes out')
  assert.equal(records.find((record) => record.event === 'sound-skipped').reason, 'muted')
  assert.equal(records.filter((record) => record.event === 'sound-played').length, 1, 'the muted turn played no cue')
})

test('the wait-on-workers rule is read live too', async () => {
  const suppressWhileChildrenRun = liveRef(true)
  const child = { id: 'c1', status: 'running', session: { header: { parentSession: 's1' } } }
  const app = harness({ suppressWhileChildrenRun }, { agents: [child] })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 70, reason: { kind: 'completed' } } })
  const skipped = await waitForEvent(app.log, 'fallback-skipped', 1000)
  assert.equal(skipped.find((record) => record.event === 'fallback-skipped').reason, 'children-running')
  assert.equal(skipped.some((record) => record.event === 'sent'), false)

  suppressWhileChildrenRun.set(false)
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 71, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'sent')
  app.dispose()

  assert.equal(records.filter((record) => record.event === 'sent').length, 1, 'the rule no longer holds back the notice')
})

test('switching do-not-disturb back on suppresses the next reminder', async () => {
  const respectDnd = liveRef(false)
  const app = harness({ respectDnd, dndCommand: dndProbe('true') })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 72, reason: { kind: 'completed' } } })
  const first = await waitForEvents(app.log, ['sent', 'sound-played'])
  assert.equal(first.some((record) => record.event === 'dnd-skipped'), false, 'respectDnd false delivers even when the probe says on')

  respectDnd.set(true)
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 73, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'dnd-skipped')
  app.dispose()

  assert.equal(records.filter((record) => record.event === 'sent').length, 1, 'the later reminder was held back')
})

/*
 * The connector channel: a second, independent exit for every notification the
 * popup path already let through. These tests drive real turns through the
 * plugin and hand in a fake channel, so the connector's own CLI work (covered in
 * connector.test.js) cannot leak into the delivery assertions.
 */

test('the Feishu connector stays off until it is switched on', async () => {
  const connector = fakeConnector()
  const app = harness({}, { connector })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 80, reason: { kind: 'completed' } } })
  await waitForEvent(app.log, 'sent')
  await settle(80)
  const records = app.read()
  app.dispose()

  assert.equal(connector.calls.length, 0, 'feishuSend defaults to off')
  assert.equal(records.some((record) => String(record.event).startsWith('connector-')), false)
  assert.equal(connector.disposed, true, 'the activation teardown disposes the connector')
})

test('an enabled connector also sends the notification, after the popup', async () => {
  const connector = fakeConnector()
  const app = harness({ feishuSend: true }, { connector })
  app.emit('session/event', session, { type: 'user/message', data: { content: [{ type: 'text', text: 'Tidy up the docs' }] } })
  app.emit('session/event', session, { type: 'turn/start', data: { turn: 81 } })
  app.emit('session/event', session, {
    type: 'assistant/message',
    data: { turn: 81, step: 1, message: { content: [{ type: 'text', text: 'Done, 3 files changed.' }] } },
  })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 81, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['sent', 'connector-sent'])
  app.dispose()

  assert.equal(connector.calls.length, 1)
  assert.deepEqual(connector.calls[0], {
    text: 'Tidy up the docs\nDone, 3 files changed.',
    target: '',
  })
  const row = records.find((record) => record.event === 'connector-sent')
  assert.equal(row.connector, 'feishu')
  assert.equal(row.code, 0)
})

test('switching feishuSend on applies to the next completed turn', async () => {
  const feishuSend = liveRef(false)
  const connector = fakeConnector()
  const app = harness({ feishuSend }, { connector })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 82, reason: { kind: 'completed' } } })
  await waitForEvent(app.log, 'sent')
  await settle(80)
  assert.equal(connector.calls.length, 0, 'the reference still says off')

  feishuSend.set(true)
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 83, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'connector-sent')
  app.dispose()

  assert.equal(connector.calls.length, 1, 'the next turn reads the new value')
  assert.equal(records.filter((record) => record.event === 'connector-sent').length, 1)
})

test('the configured receiver reaches the connector unchanged', async () => {
  const connector = fakeConnector()
  const app = harness({ feishuSend: true, feishuTarget: 'oc_123' }, { connector })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 84, reason: { kind: 'completed' } } })
  await waitForEvent(app.log, 'connector-sent')
  app.dispose()

  assert.equal(connector.calls.length, 1)
  assert.equal(connector.calls[0].target, 'oc_123')
})

test('a notification silenced by presence is not sent to Feishu either', async () => {
  const feed = fakeSessionFeed()
  const connector = fakeConnector()
  const app = harness({ feishuSend: true }, { sessionStatus: feed.feed, connector })
  feed.push('s1')
  await feed.settled()
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 85, reason: { kind: 'completed' } } })
  const records = await waitForEvent(app.log, 'presence-watching')
  await settle(80)
  const everything = app.read()
  app.dispose()

  assert.equal(records.some((record) => record.event === 'sent'), false, 'the popup stays silent')
  assert.equal(everything.some((record) => String(record.event).startsWith('connector-')), false)
  assert.equal(connector.calls.length, 0, 'the connector follows the same presence gate')
})

test('a failed connector send leaves the popup untouched', async () => {
  const connector = fakeConnector(() => ({ ok: false, detail: 'lark said no' }))
  const app = harness({ feishuSend: true }, { connector })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 86, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['sent', 'connector-failed'])
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'), 'the desktop popup still went out')
  const row = records.find((record) => record.event === 'connector-failed')
  assert.equal(row.connector, 'feishu')
  assert.equal(row.error, 'lark said no')
})

test('an unavailable connector is a skip, not a failure', async () => {
  const connector = fakeConnector(() => ({ ok: false, unsupported: true, detail: 'lark-cli not found' }))
  const app = harness({ feishuSend: true }, { connector })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 87, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['sent', 'connector-skipped'])
  app.dispose()

  assert.ok(records.some((record) => record.event === 'sent'), 'the desktop popup is independent')
  const row = records.find((record) => record.event === 'connector-skipped')
  assert.equal(row.connector, 'feishu')
  assert.equal(row.reason, 'lark-cli not found')
  assert.equal(records.some((record) => record.event === 'connector-failed'), false)
})

test('a connector with no receiver is a skip with the CLI reason', async () => {
  const connector = fakeConnector(() => ({
    ok: false,
    skipped: true,
    detail: 'no Feishu receiver: sign in once or set a target',
  }))
  const app = harness({ feishuSend: true }, { connector })
  app.emit('session/event', session, { type: 'turn/end', data: { turn: 88, reason: { kind: 'completed' } } })
  const records = await waitForEvents(app.log, ['sent', 'connector-skipped'])
  app.dispose()

  const row = records.find((record) => record.event === 'connector-skipped')
  assert.equal(row.connector, 'feishu')
  assert.equal(row.reason, 'no Feishu receiver: sign in once or set a target')
  assert.equal(records.some((record) => record.event === 'connector-failed'), false)
})
