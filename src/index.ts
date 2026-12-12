/**
 * dsh-attentive — desktop notifications when a DeepSeek Harness turn ends.
 *
 * Host-only plugin, compiled from TypeScript into `dist/` and installed as a
 * bundle in a DSH profile. It listens to the session log feed (`session/event`)
 * and, on `turn/end`, raises one popup through the platform backend: the
 * headline is the Session title and the body is the turn's own summary. It also
 * notifies when the agent blocks on an approval or a structured question, so a
 * user who walked away comes back for the reason that matters.
 *
 * Each delivered notification is also copied to an out-of-band connector when
 * `feishuSend` is on: {@link createFeishuChannel} drives the signed-in
 * `lark-cli` of `@deepseek-ai/dsh-feishu`, so the same reminder reaches Feishu.
 * The popup and the connector never wait on each other.
 *
 * Subagent sessions are skipped by default: their turns end inside the parent
 * turn and would only duplicate the parent's notification.
 *
 * This entry point only wires the pieces together — options, platform backend,
 * icon and cue assets, presence, turn bookkeeping, the `notify` tool and the
 * lifecycle — and then registers the Host hooks. What each hook decides lives in
 * the module that owns it: `turn.ts` for a turn end or a blocking request,
 * `tool.ts` for the tool and its prompt text, `delivery.ts` for the one place a
 * popup leaves through.
 */

import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createOptionSource, resolveOptions } from './config.ts'
import { createFeishuChannel } from './connectors/feishu.ts'
import { createDelivery, createRecorder } from './delivery.ts'
import { resolveCueFiles } from './cues.ts'
import { resolveLanguage } from './language.ts'
import { createBackend } from './platform/index.ts'
import type { CueSounds, DesktopBackend } from './platform/types.ts'
import { createPresence } from './presence.ts'
import { registerGuidance, registerMemberMasks, registerNotifyTool } from './tool.ts'
import { createTurnTracker } from './turn.ts'
import type {
  ApprovalRequest, DisposableConnector, PluginContext, Session, SessionEvent, UserQuestionRequest,
} from './types.ts'

// The public surface: the Host reads `name`, `inject`, `Config` and `apply`; the
// test suite and npm consumers also import the pieces below.
export { Config } from './config.ts'
export { DEFAULTS, createOptionSource, resolveOptions } from './config.ts'
export type { OptionSource } from './config.ts'
export { textOf, oneLine, truncate, plainText } from './text.ts'
export {
  localizeText, normalizeLocale, resolveLocale,
} from './i18n.ts'
export type { Locale, Localized, LocalizedText } from './i18n.ts'
export { readLocalePreference, resolveLanguage } from './language.ts'
export type { LocaleReading, LocaleSource, ResolvedLanguage } from './language.ts'
export { resolveIcon } from './platform/linux/icons.ts'
export { resolveSound } from './cues.ts'
export {
  FALLBACK_TITLE, LEVELS, NOTIFICATION_TEXT, composeNotification, notificationText, planNotification,
} from './notify.ts'
export type { LocalizedNotificationText, NotificationText } from './notify.ts'
export { DECISION_REMINDER, NOTIFY_GUIDANCE } from './tool.ts'
export {
  FEISHU_CONNECTOR, connectorText, createFeishuChannel, parseAuthStatus, resolveFeishuCli, sendArgs,
} from './connectors/feishu.ts'
export type { FeishuChannel, FeishuChannelDeps, FeishuProbe, RunHelper } from './connectors/feishu.ts'
// The Linux reference implementation owns the argv builder; it stays exported
// from here because the README documents it.
export { notificationArgs } from './platform/linux/args.ts'

/** Plugin name shown in Cordis diagnostics. */
export const name = 'dsh-attentive'

/** Registries the optional `notify` tool needs: the tool table, live agents, and the prompt. */
export const inject = ['tools', 'agents', 'systemPrompt']

/**
 * The plugin package directory: `dist/index.js` sits one level below the icons
 * and the shipped cues.
 *
 * @returns the absolute package root.
 */
function packageDirectory(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

/**
 * Switch off the settings page DSH would otherwise generate.
 *
 * The plugin draws its own page from the live volatile fields, so the automatic
 * form must not appear next to it. The settings service is optional: without it
 * the child never starts and the plugin keeps working. The owner fiber is the
 * plugin's own, not the child's, because the policy is looked up by the plugin
 * instance that renders the page.
 *
 * @param ctx - the plugin's Cordis context.
 */
function configureSettingsPage(ctx: PluginContext): void {
  const fiber = ctx.fiber
  if (fiber === undefined) return
  ctx.inject?.(['settings'], (child) => {
    child.effect(() => child.settings?.configure?.({ auto: false }, fiber))
  })
}

/** Pre-built pieces an embedding caller can hand in instead of the real ones. */
export interface ActivationDeps {
  /** Desktop backend to use instead of the platform default; tests pass a fake. */
  backend?: DesktopBackend

  /**
   * Pre-installed notification-sound names, used by tests instead of writing to
   * the real macOS sound library; the Host passes none, so the backend's
   * `installCues` decides.
   */
  cueSounds?: CueSounds

  /**
   * Connector channel every delivered notification is also sent through.
   *
   * Omitted by the Host, so activation builds the Feishu channel; the test
   * suite passes a fake to observe the delivery path without spawning
   * `lark-cli`. The activation owns and disposes whichever channel it receives.
   */
  connector?: DisposableConnector
}

/**
 * Start the notification plugin on one Host context.
 *
 * @param ctx - the plugin's Cordis context.
 * @param config - the loader row's raw config.
 */
export function apply(ctx: PluginContext, config: unknown): void {
  activate(ctx, config)
}

/**
 * Activate the plugin with pre-built pieces.
 *
 * The Host calls {@link apply}, which hands in nothing; the test suite calls
 * this directly to replace the connector channel while keeping every other
 * piece — options, presence, turn bookkeeping and delivery — exactly as the
 * Host wires them.
 *
 * @param ctx - the plugin's Cordis context.
 * @param config - the loader row's raw config.
 * @param deps - optional pre-built pieces; the Host passes none.
 */
export function activate(ctx: PluginContext, config: unknown, deps: ActivationDeps = {}): void {
  const options = resolveOptions(config)
  // Volatile fields arrive as stable references and are updated in place; the
  // source re-reads them for every decision instead of capturing apply-time values.
  const source = createOptionSource(config)
  const packageDir = packageDirectory()
  const backend = deps.backend ?? createBackend(process.platform)
  // Icon and sound resolution are filesystem probes; do them once per activation.
  // Both are platform capabilities: only a backend that implements the hook asks
  // for them, and the platform directories own what the values mean.
  const icons = backend.prepareIcons?.({
    icon: options.icon,
    iconError: options.iconError,
    iconAttention: options.iconAttention,
  }, packageDir)
  const cues = resolveCueFiles(options, packageDir, backend.cueFormat)
  // A platform that carries the cue inside the notification under a name
  // installs it once per activation; the others take a file path or play the
  // cue themselves, so they implement no hook and the caller installs nothing.
  const cueSounds = deps.cueSounds ?? backend.installCues?.(cues)
  const record = createRecorder(options.debugLog)
  // Trusted diagnostic: the language this activation speaks and the probe that
  // decided it, so a real machine can be checked without a build change. A
  // recorder without a file writes nothing, so this costs a normal profile
  // nothing at all.
  const reading = resolveLanguage(ctx, options)
  record('locale', { locale: reading.locale, source: reading.source })
  const presence = createPresence(ctx, source, record)
  const connector = deps.connector ?? createFeishuChannel({ record })
  const delivery = createDelivery({ backend, options: source, icons, cues, cueSounds, record, presence, connector })
  const turns = createTurnTracker({ ctx, options: source, record, notify: delivery.notify })

  registerNotifyTool(ctx, options, turns)
  registerMemberMasks(ctx, options, record)
  registerGuidance(ctx, options, turns)

  ctx.on('session/event', (session: Session, event: SessionEvent) => {
    turns.handleEvent(session, event)
  })
  ctx.on('session/disposed', (session: Session) => {
    turns.forget(session)
  })
  // Passive observers: never claim the request, only look at it, so answerers and
  // the approval policy keep working exactly as before. They are prepended
  // because Cordis ends a waterfall at the first listener that does not call
  // `next()`, and the Web app's forwarded Remote answerer is registered before
  // this plugin and claims the normal interactive request. Without `prepend`
  // the popup would exist for no one: the answerer decides, and the observer
  // behind it never runs.
  ctx.on('approval/request', (request: ApprovalRequest, next: () => Promise<unknown>) => {
    turns.observeApproval(request)
    return next()
  }, { prepend: true })
  ctx.on('user-questions/request', (request: UserQuestionRequest, next: () => Promise<unknown>) => {
    turns.observeQuestion(request)
    return next()
  }, { prepend: true })

  // The page is ours: no automatically generated form next to it.
  configureSettingsPage(ctx)

  // One teardown: the backend drops every child it owns, the turn state and the
  // queued decisions go away, and the heartbeat feed is forgotten.
  ctx.effect(() => () => {
    delivery.dispose()
    connector.dispose()
    turns.clear()
    presence.stop()
  }, 'dsh-attentive lifecycle')
}
