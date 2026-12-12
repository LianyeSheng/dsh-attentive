import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, join } from 'node:path'
import test, { after } from 'node:test'

import { cleanupScratch, scratch } from './support/scratch.js'

import {
  connectorText,
  createFeishuChannel,
  parseAuthStatus,
  resolveFeishuCli,
  sendArgs,
} from '../dist/index.js'

after(cleanupScratch)

/** A status document with both identities ready, as the real CLI prints it. */
const AUTH_READY = JSON.stringify({
  appId: 'cli_test',
  brand: 'feishu',
  identities: {
    bot: {
      status: 'ready',
      available: true,
      verified: true,
      openId: 'ou_bot',
      appName: 'DSH',
    },
    user: {
      status: 'ready',
      available: true,
      verified: true,
      openId: 'ou_user',
      userName: 'Wishrem',
    },
  },
  identity: 'user',
  verified: true,
})

/**
 * A fake spawn helper: records every call and answers from `handler`.
 *
 * The handler sees the same arguments `platform/run.run` receives, including the
 * child set, so a test can register a child a later `dispose()` must kill.
 */
function fakeRun(handler) {
  const calls = []
  const runner = (command, args, capture, children) => {
    calls.push({ command, args: [...args], capture, children })
    return Promise.resolve(handler({ command, args, capture, children }))
  }
  runner.calls = calls
  return runner
}

/**
 * A fake `record` that keeps every row, so the channel's own diagnostics can be
 * asserted without a debug-log file.
 */
function fakeRecorder() {
  const rows = []
  const record = (event, fields = {}) => rows.push({ event, ...fields })
  record.rows = rows
  return record
}

/**
 * The managed executable a packaged installation would resolve here.
 *
 * `resolveFeishuCli` answers from the installed `@larksuite/cli` package before
 * it looks at `PATH`. This checkout does not depend on that package, but a
 * profile-installed copy would, so the PATH tests branch on the same probe the
 * implementation performs instead of assuming one answer.
 */
function packagedCli() {
  try {
    const manifest = createRequire(import.meta.url).resolve('@larksuite/cli/package.json')
    const name = process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli'
    const executable = join(dirname(manifest), 'bin', name)
    return existsSync(executable) ? executable : undefined
  } catch {
    return undefined
  }
}

test('a verified user identity is ready and names its receiver', () => {
  assert.deepEqual(parseAuthStatus(AUTH_READY), {
    ready: true,
    userId: 'ou_user',
    userName: 'Wishrem',
  })
})

test('a verified bot is the fallback receiver', () => {
  const probe = parseAuthStatus(JSON.stringify({
    appId: 'cli_test',
    identities: {
      bot: { status: 'ready', available: true, verified: true, openId: 'ou_bot', appName: 'DSH' },
    },
  }))
  assert.deepEqual(probe, { ready: true, userId: 'ou_bot' })
})

test('an unverified or unavailable identity is not ready', () => {
  for (const user of [
    { status: 'unverified', available: true, verified: false, openId: 'ou_user' },
    { status: 'missing', available: false, verified: true, openId: 'ou_user' },
    { status: 'ready', available: false, verified: false },
  ]) {
    const probe = parseAuthStatus(JSON.stringify({ identities: { user } }))
    assert.equal(probe.ready, false, JSON.stringify(user))
    assert.equal(typeof probe.reason, 'string')
  }
})

test('an unreadable auth status is negative and never throws', () => {
  const unreadable = { ready: false, reason: 'unreadable auth status' }
  for (const stdout of ['', 'not json', 'null', '[]', '{}', '{"identities":null}']) {
    assert.doesNotThrow(() => parseAuthStatus(stdout))
    assert.deepEqual(parseAuthStatus(stdout), unreadable, JSON.stringify(stdout))
  }
})

test('a chat receiver is sent with --chat-id', () => {
  // `--as bot` is deliberate: the signed-in user identity does not carry
  // `im:message.send_as_user`, so the CLI's `auto` default cannot send, while
  // the verified app identity can.
  assert.deepEqual(sendArgs('oc_123', 'hello'), [
    'im', '+messages-send', '--text', 'hello', '--chat-id', 'oc_123', '--format', 'json', '--as', 'bot',
  ])
})

test('a user receiver uses --user-id whatever its shape', () => {
  for (const target of ['ou_abc', 'someone', 'oc']) {
    const args = sendArgs(target, 'x')
    const at = args.indexOf('--user-id')
    assert.ok(at >= 0, `${target} is addressed as a user`)
    assert.equal(args[at + 1], target)
    assert.equal(args.includes('--chat-id'), false)
    assert.deepEqual(args.slice(-4), ['--format', 'json', '--as', 'bot'])
    assert.deepEqual(args.slice(0, 3), ['im', '+messages-send', '--text'])
  }
})

test('an empty receiver builds no argv', () => {
  assert.deepEqual(sendArgs('', 'hello'), [])
  assert.deepEqual(sendArgs('   ', 'hello'), [])
})

test('the connector text is the two slots on two lines', () => {
  assert.equal(connectorText('Title', 'Body'), 'Title\nBody')
  assert.equal(connectorText('Title', ''), 'Title')
  assert.equal(connectorText('  Title\nline  ', 'Body\nsecond line'), 'Title line\nBody second line')
})

test('a long connector text stays within 2000 characters', () => {
  const text = connectorText('x'.repeat(1500), 'y'.repeat(1500))
  assert.ok(Array.from(text).length <= 2000, `got ${Array.from(text).length} characters`)
  assert.match(text, /…$/, 'the cut is marked')
})

/**
 * Create a throwaway DSH home whose `node_modules/@larksuite/cli` looks
 * installed, so the profile branch can be exercised without touching `~/.dsh`.
 */
function fakeCliPackage(root) {
  const packageRoot = join(root, 'node_modules', '@larksuite', 'cli')
  mkdirSync(join(packageRoot, 'bin'), { recursive: true })
  writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: '@larksuite/cli', version: '0.0.0-test' }))
  const name = process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli'
  const executable = join(packageRoot, 'bin', name)
  writeFileSync(executable, '#!/bin/sh\nexit 0\n')
  chmodSync(executable, 0o755)
  return executable
}

test('resolveFeishuCli prefers the managed package, else searches PATH', () => {
  const root = scratch('dsh-attentive-lark-')
  const empty = join(root, 'empty')
  const home = join(root, 'home')
  const bin = join(root, 'bin')
  mkdirSync(empty)
  mkdirSync(home)
  mkdirSync(bin)
  const name = process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli'
  const fake = join(bin, name)
  writeFileSync(fake, '#!/bin/sh\nexit 0\n')
  chmodSync(fake, 0o755)

  const packaged = packagedCli()
  assert.equal(
    resolveFeishuCli({ DSH_HOME: home, PATH: `${empty}${delimiter}${bin}` }),
    packaged ?? fake,
    packaged === undefined
      ? 'a bare checkout finds the copy on PATH'
      : 'the package the profile installed wins over PATH',
  )
})

test('resolveFeishuCli finds the CLI installed in a DSH profile', () => {
  const home = scratch('dsh-attentive-home-')
  const expected = fakeCliPackage(join(home, 'profiles', 'test'))
  const packaged = packagedCli()
  assert.equal(
    resolveFeishuCli({ DSH_HOME: home, PATH: join(home, 'empty') }),
    packaged ?? expected,
    'a symlinked checkout still finds the profile it is installed in',
  )
})

test('resolveFeishuCli reads the harness home node_modules too', () => {
  const home = scratch('dsh-attentive-home-')
  const expected = fakeCliPackage(home)
  const packaged = packagedCli()
  assert.equal(resolveFeishuCli({ DSH_HOME: home, PATH: join(home, 'empty') }), packaged ?? expected)
})

test('resolveFeishuCli answers undefined when neither source has a CLI', () => {
  const empty = scratch('dsh-attentive-lark-')
  const home = join(empty, 'home')
  mkdirSync(home)
  const packaged = packagedCli()
  // A profile-installed copy has a managed executable; this checkout does not,
  // which is exactly the "nothing found" case the contract returns undefined for.
  assert.equal(resolveFeishuCli({ DSH_HOME: home, PATH: join(empty, 'bin') }), packaged)
  if (packaged === undefined) assert.equal(resolveFeishuCli({ DSH_HOME: home, PATH: '' }), undefined)
})

test('probe reads the account once and reuses the answer', async () => {
  const record = fakeRecorder()
  const run = fakeRun(() => ({ code: 0, signal: null, stdout: AUTH_READY, stderr: '' }))
  const channel = createFeishuChannel({ record, cli: '/path/to/lark-cli', run })
  const first = await channel.probe()
  const second = await channel.probe()
  channel.dispose()

  assert.deepEqual(first, { ready: true, userId: 'ou_user', userName: 'Wishrem' })
  assert.equal(second, first, 'the cached answer is the same value')
  assert.equal(run.calls.length, 1, 'the second probe did not spawn')
  assert.equal(run.calls[0].command, '/path/to/lark-cli')
  assert.deepEqual(run.calls[0].args, ['auth', 'status', '--verify', '--json'])
  assert.deepEqual(record.rows, [{ event: 'connector-probe', connector: 'feishu', ready: true }])
})

test('concurrent probes share one child', async () => {
  let release
  const run = fakeRun(() => new Promise((resolve) => {
    release = () => resolve({ code: 0, signal: null, stdout: AUTH_READY, stderr: '' })
  }))
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  const first = channel.probe()
  const second = channel.probe()
  assert.equal(run.calls.length, 1, 'the second caller joined the probe in flight')
  release()
  const [a, b] = await Promise.all([first, second])
  channel.dispose()

  assert.deepEqual(a, b)
  assert.deepEqual(a, { ready: true, userId: 'ou_user', userName: 'Wishrem' })
  assert.equal(run.calls.length, 1)
})

test('a failing auth status leaves the channel not ready', async () => {
  const run = fakeRun(() => ({ code: 1, signal: null, stdout: '', stderr: '{"ok":false}' }))
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  const probe = await channel.probe()
  const sent = await channel.send('hello', '')
  channel.dispose()

  assert.equal(probe.ready, false)
  assert.equal(probe.reason, 'auth status failed')
  assert.deepEqual(sent, { ok: false, detail: 'auth status failed' })
  assert.equal(run.calls.length, 1, 'no message was attempted')
})

test('a send with no receiver messages the signed-in user', async () => {
  const run = fakeRun(({ args }) => args[0] === 'im'
    ? { code: 0, signal: null, stdout: '{"ok":true}', stderr: '' }
    : { code: 0, signal: null, stdout: AUTH_READY, stderr: '' })
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  const result = await channel.send(connectorText('Title', 'Body'), '')
  channel.dispose()

  assert.deepEqual(result, { ok: true, code: 0, detail: '' })
  assert.equal(run.calls.length, 2, 'one account probe, one message')
  assert.deepEqual(run.calls[1].args, [
    'im', '+messages-send', '--text', 'Title\nBody', '--user-id', 'ou_user', '--format', 'json', '--as', 'bot',
  ])
  assert.deepEqual(run.calls[1].capture, { stdout: 4000, stderr: 2000 })
})

test('a configured chat receiver reaches the CLI as --chat-id', async () => {
  const run = fakeRun(({ args }) => args[0] === 'im'
    ? { code: 0, signal: null, stdout: '{"ok":true}', stderr: '' }
    : { code: 0, signal: null, stdout: AUTH_READY, stderr: '' })
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  const result = await channel.send('hello', 'oc_123')
  channel.dispose()

  assert.deepEqual(result, { ok: true, code: 0, detail: '' })
  assert.deepEqual(run.calls[1].args, [
    'im', '+messages-send', '--text', 'hello', '--chat-id', 'oc_123', '--format', 'json', '--as', 'bot',
  ])
})

test('a ready account without an open id sends nothing and says why', async () => {
  const noOpenId = JSON.stringify({ identities: { user: { available: true, verified: true } } })
  const run = fakeRun(() => ({ code: 0, signal: null, stdout: noOpenId, stderr: '' }))
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  const result = await channel.send('hello', '')
  channel.dispose()

  assert.deepEqual(result, {
    ok: false,
    skipped: true,
    detail: 'no Feishu receiver: sign in once or set a target',
  })
  assert.equal(run.calls.length, 1, 'only the account probe ran')
})

test('a failed send reports stderr and the exit code', async () => {
  const run = fakeRun(({ args }) => args[0] === 'im'
    ? { code: 1, signal: null, stdout: '', stderr: '  deny: scope missing  ' }
    : { code: 0, signal: null, stdout: AUTH_READY, stderr: '' })
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  const result = await channel.send('hello', 'ou_someone')
  channel.dispose()

  assert.deepEqual(result, { ok: false, code: 1, detail: 'deny: scope missing' })
})

test('a long failure detail is capped at 500 characters', async () => {
  const run = fakeRun(({ args }) => args[0] === 'im'
    ? { code: 1, signal: null, stdout: '', stderr: 'x'.repeat(900) }
    : { code: 0, signal: null, stdout: AUTH_READY, stderr: '' })
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  const result = await channel.send('hello', 'ou_someone')
  channel.dispose()

  assert.equal(result.detail.length, 500)
})

test('a missing lark-cli is reported as unsupported without spawning', async () => {
  const run = fakeRun(() => {
    throw new Error('the missing CLI must not be spawned')
  })
  const channel = createFeishuChannel({ record: () => {}, resolveCli: () => undefined, run })
  const probe = await channel.probe()
  const result = await channel.send('hello', '')
  channel.dispose()

  assert.deepEqual(probe, { ready: false, reason: 'lark-cli not found' })
  assert.deepEqual(result, { ok: false, unsupported: true, detail: 'lark-cli not found' })
  assert.equal(run.calls.length, 0)
})

test('dispose kills the children the channel still owns', async () => {
  const killed = []
  const run = fakeRun(({ children }) => {
    const child = { kill: () => killed.push(child) }
    children.add(child)
    return new Promise(() => {})
  })
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  void channel.send('hello', '').catch(() => {})
  assert.equal(run.calls.length, 1, 'the probe is in flight')
  channel.dispose()

  assert.equal(killed.length, 1, 'the pending child was killed')
})

test('a throwing spawn helper still answers instead of rejecting', async () => {
  const run = () => {
    throw new Error('boom')
  }
  const channel = createFeishuChannel({ record: () => {}, cli: '/path/to/lark-cli', run })
  const probe = await channel.probe()
  const result = await channel.send('hello', '')
  channel.dispose()

  assert.equal(probe.ready, false)
  assert.equal(probe.reason, 'Error: boom')
  assert.deepEqual(result, { ok: false, detail: 'Error: boom' })
})
