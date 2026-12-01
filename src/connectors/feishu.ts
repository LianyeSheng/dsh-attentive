/**
 * The Feishu connector channel: an extra copy of every reminder, sent through
 * the official `lark-cli` that `@deepseek-ai/dsh-feishu` manages.
 *
 * A desktop popup only reaches the machine the user is sitting at; the connector
 * repeats the same notification where the user already is, using the account
 * they already signed in through `@deepseek-ai/dsh-feishu`. The channel is
 * strictly additional: `delivery.ts` raises the popup first and hands the text
 * here without waiting for the result.
 *
 * This module owns three uncertain things and hides all of them behind a
 * promise that never rejects: where the executable lives, whether the account is
 * usable right now, and how one `im +messages-send` call ended. Detection is
 * cached for thirty seconds because both answers cost a child process and a
 * notification storm would otherwise probe the account once per popup.
 */

import type { ChildProcess } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

import type { Recorder } from '../delivery.ts'
import { killAll, run, type RunResult } from '../platform/run.ts'
import { oneLine, truncate } from '../text.ts'
import type { Connector, ConnectorResult } from '../types.ts'

/** The connector name every debug-log row carries. */
export const FEISHU_CONNECTOR = 'feishu'

/** The executable name the CLI's own guides use. */
const PROGRAM = 'lark-cli'

/** One `auth status --verify --json` call and its answer. */
const AUTH_ARGS: readonly string[] = ['auth', 'status', '--verify', '--json']

/** How long one answer is reused, in milliseconds. */
const PROBE_TTL_MS = 30_000

/** Caps for the two kinds of child: a status document is larger than an ack. */
const PROBE_STDOUT = 8192
const PROBE_STDERR = 4096
const SEND_STDOUT = 4000
const SEND_STDERR = 2000

/** How much of an error message reaches the debug log. */
const MAX_DETAIL_CHARS = 500

/** The most a Feishu text may carry; the desktop slots are shorter anyway. */
const MAX_TEXT_CHARS = 2000

/** Why the channel cannot work at all on this machine. */
const CLI_MISSING = 'lark-cli not found'

/** Why the CLI is present but cannot send: no usable signed-in identity. */
const NOT_READY = 'Feishu account is not signed in'

/** Why a status answer could not be understood. */
const UNREADABLE = 'unreadable auth status'

/** What the account probe learned. */
export interface FeishuProbe {
  /** True only when a user or bot identity is available and verified. */
  ready: boolean
  /** Open id of the signed-in identity; the default receiver. */
  userId?: string
  /** Display name of the signed-in user identity, when the CLI printed one. */
  userName?: string
  /** Short explanation of a negative answer. */
  reason?: string
}

/** The spawn helper, injectable so the test suite can fake the CLI. */
export type RunHelper = typeof run

/** Everything the channel needs from its surroundings. */
export interface FeishuChannelDeps {
  /** Debug-log writer; the channel records one row per real probe. */
  record: Recorder
  /** Environment whose `PATH` is searched for the executable; defaults to `process.env`. */
  env?: Record<string, string | undefined>
  /** Explicit executable path; wins over discovery. */
  cli?: string
  /** Spawn helper; defaults to the platform's `run`. */
  run?: RunHelper
  /**
   * Executable discovery override.
   *
   * The test suite uses it to simulate a machine with no `lark-cli` without
   * depending on what this checkout happens to resolve.
   */
  resolveCli?: (env: Record<string, string | undefined>) => string | undefined
}

/** The Feishu arm of the extra channel. */
export interface FeishuChannel extends Connector {
  /** Read the signed-in account, reusing the last answer for thirty seconds. */
  probe(): Promise<FeishuProbe>
  /**
   * Send one text to one receiver.
   *
   * @param text - the notification text, at most two lines.
   * @param target - a chat id, a user open id, or empty for the signed-in account.
   * @returns what the CLI did; never rejects.
   */
  send(text: string, target: string): Promise<ConnectorResult>
  /** Kill every child the channel still owns; called when the plugin unloads. */
  dispose(): void
}

/** One identity entry of the status document, as far as this plugin reads it. */
interface Identity {
  available: boolean
  verified: boolean
  userId?: string
  userName?: string
}

/**
 * Parse one `auth status --verify --json` document.
 *
 * The CLI prints `identities.user` and `identities.bot`; the user identity is
 * preferred because a direct message should come from the person who signed in,
 * and the bot is the fallback for an app that has no user session. A document
 * this function cannot read never throws: it answers `ready: false` so one odd
 * CLI release cannot break delivery.
 *
 * @param stdout - everything the command printed on standard output.
 * @returns the probe answer; `ready` is true only for an available, verified
 *   identity.
 */
export function parseAuthStatus(stdout: string): FeishuProbe {
  if (typeof stdout !== 'string') return { ready: false, reason: UNREADABLE }
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return { ready: false, reason: UNREADABLE }
  }
  if (parsed === null || typeof parsed !== 'object') return { ready: false, reason: UNREADABLE }
  const identities = (parsed as { identities?: unknown }).identities
  if (identities === null || typeof identities !== 'object') return { ready: false, reason: UNREADABLE }
  const fields = identities as Record<string, unknown>
  const user = readIdentity(fields.user)
  const bot = readIdentity(fields.bot)
  if (user !== undefined && user.available && user.verified) {
    return {
      ready: true,
      ...user.userId === undefined ? {} : { userId: user.userId },
      ...user.userName === undefined ? {} : { userName: user.userName },
    }
  }
  // A bot has no user name, but its open id addresses the same app account.
  if (bot !== undefined && bot.verified && bot.userId !== undefined) {
    return { ready: true, userId: bot.userId }
  }
  return { ready: false, reason: NOT_READY }
}

/**
 * Read one identity entry, tolerating every missing or mistyped field.
 *
 * @param raw - the `identities.user` or `identities.bot` value.
 * @returns the fields this plugin uses, or `undefined` when it is not an object.
 */
function readIdentity(raw: unknown): Identity | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const fields = raw as Record<string, unknown>
  const openId = typeof fields.openId === 'string' && fields.openId !== '' ? fields.openId : undefined
  const userName = typeof fields.userName === 'string' && fields.userName !== '' ? fields.userName : undefined
  return {
    available: fields.available === true,
    verified: fields.verified === true,
    ...openId === undefined ? {} : { userId: openId },
    ...userName === undefined ? {} : { userName },
  }
}

/**
 * Find the managed `lark-cli` executable.
 *
 * The copies are tried in the order that keeps the plugin close to the account
 * it is allowed to use: the package resolved from this module (a plugin
 * installed into the profile), then a profile under `DSH_HOME` (a plugin
 * symlinked from a checkout, where module resolution walks the checkout
 * instead), then `PATH` (a system-wide install). A path is returned only when
 * the executable file is actually there.
 *
 * @param env - environment whose `PATH` is searched; defaults to `process.env`.
 *   `DSH_HOME` may name the harness home directory; it defaults to `~/.dsh`.
 * @returns the absolute path of an existing executable, or `undefined`.
 */
export function resolveFeishuCli(env: Record<string, string | undefined> = process.env): string | undefined {
  const managed = managedCli()
  if (managed !== undefined && existsSync(managed)) return managed
  const profile = profileCli(env)
  if (profile !== undefined) return profile
  const searchPath = env.PATH ?? env.Path ?? ''
  for (const directory of searchPath.split(delimiter)) {
    if (directory === '') continue
    const candidate = join(directory, executableName())
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/**
 * The executable inside a profile's installed `@larksuite/cli` package.
 *
 * A dotfiles checkout is symlinked into `profiles/<name>/node_modules`, so the
 * plugin's own module resolution stops at the checkout and never sees the
 * profile. Walking the profile directories directly covers that install style,
 * and the harness home itself is the last place before `PATH` because a shared
 * installation may live there.
 *
 * @param env - environment supplying `DSH_HOME`; defaults to `~/.dsh`.
 * @returns the executable path, or `undefined` when no profile has one.
 */
function profileCli(env: Record<string, string | undefined>): string | undefined {
  const home = env.DSH_HOME !== undefined && env.DSH_HOME !== '' ? env.DSH_HOME : join(homedir(), '.dsh')
  const profiles = join(home, 'profiles')
  let names: string[] = []
  try {
    // Filesystem order is not an API; sort so two runs agree on the profile.
    names = readdirSync(profiles).sort()
  } catch {
    // A harness home without a profiles directory is simply not an answer.
  }
  for (const name of names) {
    const candidate = packageCli(join(profiles, name, 'node_modules'))
    if (candidate !== undefined) return candidate
  }
  return packageCli(join(home, 'node_modules'))
}

/**
 * The executable inside one `node_modules` directory's `@larksuite/cli`.
 *
 * @param modules - a `node_modules` directory.
 * @returns the executable path when the package and its binary both exist.
 */
function packageCli(modules: string): string | undefined {
  const manifest = join(modules, '@larksuite', 'cli', 'package.json')
  if (!existsSync(manifest)) return undefined
  const executable = join(dirname(manifest), 'bin', executableName())
  return existsSync(executable) ? executable : undefined
}

/**
 * The executable inside the installed `@larksuite/cli` package.
 *
 * @returns its path, or `undefined` when this installation cannot resolve the
 *   package (a bare checkout, or a plugin loaded outside the profile).
 */
function managedCli(): string | undefined {
  try {
    const manifest = createRequire(import.meta.url).resolve('@larksuite/cli/package.json')
    return join(dirname(manifest), 'bin', executableName())
  } catch {
    return undefined
  }
}

/**
 * The executable's file name on this platform.
 *
 * @returns `lark-cli`, or `lark-cli.exe` on Windows.
 */
function executableName(): string {
  return process.platform === 'win32' ? `${PROGRAM}.exe` : PROGRAM
}

/**
 * Build the arguments of one `im +messages-send` call.
 *
 * The receiver decides the flag: `oc_…` is a chat, `ou_…` and every other
 * non-empty value are a user open id. An empty receiver is the caller's
 * mistake: it answers an empty argv so the channel can skip the send instead of
 * spawning a command the CLI is guaranteed to reject. This function never
 * resolves the signed-in account itself; it only turns what it is given into a
 * stable argv.
 *
 * @param target - the receiver, already resolved by the caller.
 * @param text - the message text, already flattened by {@link connectorText}.
 * @returns the argv after the executable, or `[]` for an empty receiver.
 */
export function sendArgs(target: string, text: string): string[] {
  const receiver = target.trim()
  if (receiver === '') return []
  const address = receiver.startsWith('oc_') ? ['--chat-id', receiver] : ['--user-id', receiver]
  // `--as bot` pins the app identity. Signing in through `@deepseek-ai/dsh-feishu`
  // grants the end user read scopes, not `im:message.send_as_user`, so the CLI's
  // `auto` default (the user) answers a send with `missing_scope`; the app bot's
  // verified identity is the one that can deliver a reminder. A group chat
  // receiver must therefore have the app added to it.
  return ['im', '+messages-send', '--text', text, ...address, '--format', 'json', '--as', 'bot']
}

/**
 * Compose the Feishu wire text.
 *
 * A popup is a headline plus one body line, so the connector sends the same two
 * slots: the title, then the body on a second line. Each slot is flattened
 * because Feishu rejects control characters in a text message, and the whole
 * thing is capped so one long turn cannot produce an oversized request.
 *
 * @param title - the notification headline.
 * @param body - the notification body; empty sends the headline alone.
 * @returns one or two lines, at most {@link MAX_TEXT_CHARS} characters.
 */
export function connectorText(title: string, body: string): string {
  const headline = oneLine(title)
  const detail = oneLine(body)
  const composed = headline === '' ? detail : detail === '' ? headline : `${headline}\n${detail}`
  // `truncate` marks a cut with one more character, so the budget is one short.
  return truncate(composed, MAX_TEXT_CHARS - 1)
}

/**
 * Normalize a text that a caller composed itself.
 *
 * The delivery path already used {@link connectorText}; this keeps the channel
 * safe for any other caller: at most two non-empty lines, no control
 * characters, and the same length cap.
 *
 * @param text - arbitrary text.
 * @returns the sendable form, or an empty string when nothing is left.
 */
function clampText(text: string): string {
  if (typeof text !== 'string') return ''
  const lines = text
    .split(/\r?\n/)
    .map((line) => oneLine(line))
    .filter((line) => line !== '')
  return truncate(lines.slice(0, 2).join('\n'), MAX_TEXT_CHARS - 1)
}

/**
 * Turn one `auth status` run into a probe answer.
 *
 * @param result - how the command ended.
 * @returns the account answer; a killed or unreachable CLI is not ready.
 */
function interpretProbe(result: RunResult): FeishuProbe {
  const parsed = parseAuthStatus(result.stdout)
  if (result.code === 0) return parsed
  // A non-zero exit is expected when no account is configured; the CLI writes a
  // JSON error to stderr, so a readable stdout document still wins.
  if (parsed.ready || parsed.reason !== UNREADABLE) return parsed
  const error = result.error?.trim()
  return { ready: false, reason: error !== undefined && error !== '' ? error : 'auth status failed' }
}

/**
 * Turn a failed send into the one line the debug log keeps.
 *
 * @param result - how the command ended.
 * @returns the first 500 characters of stderr, else the spawn error, else a
 *   description of the exit code.
 */
function failureDetail(result: RunResult): string {
  const stderr = oneLine(result.stderr).slice(0, MAX_DETAIL_CHARS)
  if (stderr !== '') return stderr
  if (result.error !== undefined && result.error !== '') return result.error.slice(0, MAX_DETAIL_CHARS)
  return result.code === null ? 'lark-cli did not start' : `lark-cli exited with code ${String(result.code)}`
}

/**
 * Create the Feishu connector channel.
 *
 * Nothing is spawned at creation: the first notification decides whether the
 * executable and the account are usable, and both answers are reused for thirty
 * seconds. Concurrent notifications share one probe instead of one child each.
 *
 * @param deps - the debug-log writer and optional discovery/spawn overrides.
 * @returns the channel, with a disposer for its children.
 */
export function createFeishuChannel(deps: FeishuChannelDeps): FeishuChannel {
  const { record } = deps
  const spawn = deps.run ?? run
  const env = deps.env ?? process.env
  const discover = deps.resolveCli ?? resolveFeishuCli
  /** Every child this channel still owns, so unloading can kill them. */
  const children = new Set<ChildProcess>()
  /** Last answer and when it was produced. */
  let cached: { at: number; value: FeishuProbe } | undefined
  /** The probe in flight, shared by every caller while it runs. */
  let inFlight: Promise<FeishuProbe> | undefined

  /**
   * Write one diagnostic row, never letting the log break delivery.
   *
   * @param event - the event name.
   * @param fields - the row's fields.
   */
  const note = (event: string, fields: Record<string, unknown>): void => {
    try {
      record(event, fields)
    } catch {
      // The debug log is observability, not a delivery dependency.
    }
  }

  /**
   * Cache one answer.
   *
   * @param value - the answer to keep.
   * @returns the same value, for a one-line return.
   */
  const remember = (value: FeishuProbe): FeishuProbe => {
    cached = { at: Date.now(), value }
    return value
  }

  /**
   * Find the executable for this call.
   *
   * @returns the path, or `undefined` when neither the package nor `PATH` has it.
   */
  const executable = (): string | undefined => deps.cli ?? discover(env)

  /** Read the account, caching a spawn's answer and sharing one probe. */
  const probe = (): Promise<FeishuProbe> => {
    try {
      // Installing the CLI after a failed probe should not wait out the TTL.
      const healed = cached !== undefined
        && cached.value.reason === CLI_MISSING
        && executable() !== undefined
      if (cached !== undefined && !healed && Date.now() - cached.at < PROBE_TTL_MS) {
        return Promise.resolve(cached.value)
      }
      if (inFlight !== undefined) return inFlight
      const cli = executable()
      if (cli === undefined) return Promise.resolve(remember({ ready: false, reason: CLI_MISSING }))
      const work = spawn(cli, AUTH_ARGS, { stdout: PROBE_STDOUT, stderr: PROBE_STDERR }, children)
        .then((result) => remember(interpretProbe(result)))
        .catch((error: unknown) => remember({ ready: false, reason: String(error) }))
      let pending: Promise<FeishuProbe>
      pending = work.finally(() => {
        if (inFlight === pending) inFlight = undefined
      })
      inFlight = pending
      void pending.then((value) => {
        note('connector-probe', value.ready
          ? { connector: FEISHU_CONNECTOR, ready: true }
          : { connector: FEISHU_CONNECTOR, ready: false, reason: value.reason ?? '' })
      })
      return pending
    } catch (error) {
      return Promise.resolve({ ready: false, reason: String(error) })
    }
  }

  /** Send one text; every failure becomes a result instead of a rejection. */
  const send = async (text: string, target: string): Promise<ConnectorResult> => {
    try {
      const cli = executable()
      if (cli === undefined) return { ok: false, unsupported: true, detail: CLI_MISSING }
      const shaped = clampText(text)
      if (shaped === '') return { ok: false, detail: 'empty notification text' }
      // A notification storm probes once; a missing account sends nothing.
      const state = await probe()
      if (!state.ready) return { ok: false, detail: state.reason ?? NOT_READY }
      const configured = typeof target === 'string' ? target.trim() : ''
      const receiver = configured !== '' ? configured : state.userId ?? ''
      if (receiver === '') {
        return { ok: false, skipped: true, detail: 'no Feishu receiver: sign in once or set a target' }
      }
      const result = await spawn(cli, sendArgs(receiver, shaped), { stdout: SEND_STDOUT, stderr: SEND_STDERR }, children)
      if (result.code === 0) return { ok: true, code: 0, detail: '' }
      return { ok: false, code: result.code, detail: failureDetail(result) }
    } catch (error) {
      return { ok: false, detail: String(error) }
    }
  }

  return {
    probe,
    send,
    dispose(): void {
      killAll(children)
    },
  }
}
