/**
 * The one exit every notification leaves through.
 *
 * One call here decides whether the user is watching (presence gate), hands the
 * popup to the platform backend, plays the outcome's cue, and writes the
 * debug-log row. Nothing above this module touches a process or a backend:
 * `turn.ts`, `tool.ts` and `presence` only compose text and call
 * {@link Delivery.notify}, so there is exactly one place where a popup is
 * suppressed, deduplicated or logged.
 *
 * The debug log is the plugin's only observability: `record` writes one JSON
 * line per event to the configured file and stays a no-op when no file is set.
 * Event names and fields are a contract with the README and the tests.
 */

import { appendFile } from 'node:fs/promises'

import type { OptionSource } from './config.ts'
import { connectorText, FEISHU_CONNECTOR } from './connectors/feishu.ts'
import { cueFor } from './cues.ts'
import type { ComposedNotification } from './notify.ts'
import type {
  BackendOptions, CueFiles, CueSounds, DeliveryResult, DesktopBackend, IconResolver, NotificationRequest,
} from './platform/types.ts'
import type { Presence } from './presence.ts'
import { plainText } from './text.ts'
import type { Connector, ConnectorResult, Session } from './types.ts'

/** Write one debug-log row; a recorder with no file is a no-op. */
export type Recorder = (event: string, fields?: Record<string, unknown>) => void

/** Per-call knobs of one delivery. */
export interface NotifyFlags {
  /** Whether this delivery plays a cue; defaults to true. */
  withSound?: boolean
  /** Skip the presence gate: used for failures and blocks. */
  ignorePresence?: boolean
}

/** How one notification reaches the user. */
export type Notify = (
  session: Session | undefined,
  notification: ComposedNotification | null,
  flags?: NotifyFlags,
) => void

/** Everything the delivery needs from its surroundings. */
export interface DeliveryDeps {
  backend: DesktopBackend
  /**
   * Live option source. `soundEnabled` is read per delivery, so a settings
   * change applies to the next popup; the executable name and the notification
   * style were fixed when the plugin was activated.
   */
  options: OptionSource
  /**
   * Pre-resolved icons for a platform that can show one; undefined for macOS
   * and Windows, which show no custom icon.
   */
  icons?: IconResolver
  cues: CueFiles
  /**
   * Installed sound names for a backend that carries the cue in the
   * notification; undefined for every other backend.
   */
  cueSounds?: CueSounds
  record: Recorder
  presence: Presence
  /**
   * Extra out-of-band channel that also receives each notification when
   * `feishuSend` is on. It never replaces or delays the popup: a failed send,
   * a missing CLI or a slow account probe only costs its own debug-log row.
   */
  connector?: Connector
}

/** The plugin's single delivery point. */
export interface Delivery {
  notify: Notify
  /** Kill every child the backend still owns; called when the plugin unloads. */
  dispose(): void
}

/**
 * Create the debug-log writer.
 *
 * @param file - the configured log path; an empty string disables logging.
 * @returns a recorder that never throws and never waits.
 */
export function createRecorder(file: string): Recorder {
  if (file === '') return () => {}
  return (event, fields = {}) => {
    appendFile(file, `${JSON.stringify({ at: new Date().toISOString(), event, ...fields })}\n`).catch(() => {})
  }
}

/**
 * Create the delivery point.
 *
 * @param deps - the backend, options, resolved assets, log writer and presence.
 * @returns the plugin's only way to raise a popup.
 */
export function createDelivery(deps: DeliveryDeps): Delivery {
  const { backend, options, icons, cues, cueSounds, record, presence, connector } = deps
  /** Values that only change when the plugin is remounted. */
  const initial = options.current()
  /** The configured executable name, passed through per call. */
  const backendOptions: BackendOptions = {
    command: initial.command,
  }
  /** True while a cue plays, so two simultaneous turns cannot overlap into noise. */
  let sounding = false

  /**
   * Pick the installed notification-sound name for one cue key.
   *
   * @param cue - the cue key; `null` means "this notification has no cue".
   * @returns the sound name, or `''` when this cue is silent.
   */
  const soundNameFor = (cue: string | null): string => {
    if (cueSounds === undefined) return ''
    if (cue === 'error') return cueSounds.error
    if (cue === 'attention') return cueSounds.attention
    if (cue === 'completed') return cueSounds.completed
    return ''
  }

  /**
   * Play one cue, unless one is already playing.
   *
   * @param key - the cue key; `null` means "this notification has no cue".
   */
  const playCue = (key: string | null): void => {
    if (key === null) return
    if (sounding) {
      record('sound-skipped', { reason: 'busy', cue: key })
      return
    }
    const file = cueFor(cues, key)
    if (file === '') return
    const play = backend.playCue
    if (play === undefined) {
      record('sound-unsupported', { file })
      return
    }
    let pending: Promise<DeliveryResult>
    try {
      // Sound follows the platform's output volume; the plugin only picks the
      // file.
      pending = play(file, backendOptions)
    } catch (error) {
      record('sound-spawn-failed', { file, error: String(error) })
      return
    }
    sounding = true
    void pending.then((result) => {
      sounding = false
      if (result.ok) {
        record('sound-played', { file, code: result.code ?? null, signal: result.signal ?? null })
        return
      }
      record('sound-failed', { file, error: result.detail ?? '' })
    }, (error: unknown) => {
      sounding = false
      record('sound-failed', { file, error: String(error) })
    })
  }


  /**
   * Play the cue unless the user muted every cue.
   *
   * @param key - the cue key of the notification being delivered.
   */
  const playCueIfAllowed = (key: string | null): void => {
    if (!options.current().soundEnabled) {
      if (key !== null) record('sound-skipped', { reason: 'muted', cue: key })
      return
    }
    playCue(key)
  }


  /**
   * Also hand one delivered notification to the connector channel.
   *
   * This is the second, independent exit of a notification. It runs only after
   * the presence gate and the master switch have let the notification through,
   * so the connector follows the same rule as the popup: speak only when the
   * user is not already looking. `feishuSend` and `feishuTarget` are read per
   * delivery, and the result is logged asynchronously so a slow `lark-cli`
   * never holds up the popup path.
   *
   * @param message - the already-cleaned title and body of this notification.
   */
  const sendViaConnector = (message: { title: string; body: string }): void => {
    const live = options.current()
    if (!live.feishuSend) return
    if (connector === undefined) {
      record('connector-skipped', { connector: FEISHU_CONNECTOR, reason: 'connector not wired' })
      return
    }
    const text = connectorText(message.title, message.body)
    let pending: Promise<ConnectorResult>
    try {
      pending = connector.send(text, live.feishuTarget)
    } catch (error) {
      record('connector-failed', { connector: FEISHU_CONNECTOR, error: String(error) })
      return
    }
    void pending.then((result) => {
      if (result.ok) {
        record('connector-sent', {
          connector: FEISHU_CONNECTOR,
          code: result.code ?? null,
          detail: result.detail ?? '',
        })
        return
      }
      // A missing CLI or a configuration with no receiver is a skip: nothing
      // was attempted, so it must not look like a delivery failure.
      if (result.unsupported === true || result.skipped === true) {
        record('connector-skipped', { connector: FEISHU_CONNECTOR, reason: result.detail ?? 'unsupported' })
        return
      }
      record('connector-failed', { connector: FEISHU_CONNECTOR, error: result.detail ?? 'send failed' })
    }, (error: unknown) => {
      record('connector-failed', { connector: FEISHU_CONNECTOR, error: String(error) })
    })
  }

  /**
   * Hand one composed notification to the backend.
   *
   * @param notification - `{ title, body, sound }` from `composeNotification`.
   * @param withSound - whether this delivery plays a cue.
   */
  const send = (notification: ComposedNotification, withSound: boolean): void => {
    if (!initial.enabled) return
    const carriesSound = backend.soundInNotification === true
    // The mute switch is live and applies to both delivery paths: a carrying
    // backend must stop naming a sound, not only stop spawning a player.
    const soundOn = options.current().soundEnabled
    const wantsSound = withSound && soundOn
    const icon = icons?.for(notification.sound) ?? ''
    // Titles arrive composed, but the tool's own value is not guaranteed to be
    // flattened, so the title is cleaned once more here.
    const message = { title: plainText(notification.title), body: notification.body }
    const request: NotificationRequest = {
      title: message.title,
      body: message.body,
      icon,
      appName: initial.appName,
      // The value comes from the profile; the platform's own tool validates it.
      urgency: initial.urgency as NotificationRequest['urgency'],
      timeoutMs: initial.timeoutMs,
      cue: wantsSound ? notification.sound : null,
      withSound: wantsSound,
      soundName: carriesSound && wantsSound ? soundNameFor(notification.sound) : '',
      cueFile: carriesSound && wantsSound ? cueFor(cues, notification.sound) : '',
    }
    // The extra channel goes out on its own: a backend that cannot spawn, or a
    // Feishu call that fails, must not silence the other path.
    sendViaConnector(message)
    let pending: Promise<DeliveryResult>
    try {
      pending = backend.notify(request, backendOptions)
    } catch (error) {
      record('spawn-failed', { error: String(error) })
      return
    }
    // A sound-carrying backend already handed the cue to the platform; playing
    // it here too would double the sound and bypass Focus.
    if (carriesSound && withSound && !soundOn) {
      record('sound-skipped', { reason: 'muted', cue: notification.sound })
    }
    if (withSound && !carriesSound) playCueIfAllowed(notification.sound)
    void pending.then((result) => {
      // A null code is a backend that reported a spawn failure (macOS and
      // Windows keep the code nullable); undefined is one that never answered.
      if (result.code === undefined || result.code === null) {
        // No exit code means the platform never ran the popup at all.
        record('failed', { title: message.title, error: result.detail ?? '' })
        return
      }
      record('sent', {
        title: message.title,
        body: message.body,
        icon,
        code: result.code,
        signal: result.signal ?? null,
        // The backend's `detail` is the tool's standard error, logged under the
        // field name the README documents.
        stderr: result.detail ?? '',
      })
    }, (error: unknown) => {
      record('failed', { title: message.title, error: String(error) })
    })
  }

  /**
   * Deliver one notification, after the presence check unless it is bypassed.
   *
   * @param session - Session the popup belongs to; `undefined` skips presence.
   * @param notification - `{ title, body, sound }`, or `null` to send nothing.
   * @param flags - `withSound`, and `ignorePresence` for failures the model had
   *   no chance to announce itself for.
   */
  const notify: Notify = (session, notification, flags = {}) => {
    if (!initial.enabled || notification === null) return
    const { withSound = true, ignorePresence = false } = flags
    if (!ignorePresence && session !== undefined && presence.watching(session)) {
      record('presence-watching', { session: String(session.id) })
      return
    }
    send(notification, withSound)
  }

  return {
    notify,
    dispose(): void {
      backend.dispose()
    },
  }
}
