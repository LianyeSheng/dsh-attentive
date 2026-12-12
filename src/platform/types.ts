/**
 * The one interface the rest of the plugin talks to the desktop through.
 *
 * Everything that differs between operating systems stays below this line: how
 * a popup is raised, which process plays or installs a cue, and whether a custom
 * icon exists at all. The Host half above it knows nothing about `notify-send`,
 * PowerShell, `osascript`, `~/Library/Sounds` or the freedesktop icon theme; a
 * specialization that has to run above the backend is one of the optional hooks
 * below.
 *
 * The contract is deliberately promise-based and exception-free: a backend
 * either performs the action or reports why it could not, and the caller owns
 * logging. A backend never throws and never rejects.
 */

/** Platforms with a first-party implementation. */
export type PlatformId = 'linux' | 'darwin' | 'win32'

/** One resolved cue file per outcome; an empty string means "play nothing". */
export interface CueFiles {
  completed: string
  error: string
  attention: string
}

/** Installed notification-sound name per outcome; an empty string is silence. */
export interface CueSounds {
  completed: string
  error: string
  attention: string
}

/** The configured icon values; what they mean is up to the platform. */
export interface IconSettings {
  icon: string
  iconError: string
  iconAttention: string
}

/** What one platform shows for a cue. */
export interface IconResolver {
  /**
   * @param cue - the cue key the notification carries; `null` means none.
   * @returns an icon path or theme name, or `''` for no icon.
   */
  for(cue: string | null): string
}

/** One popup to raise. */
export interface NotificationRequest {
  /** Headline, already flattened to one line by the caller. */
  title: string
  /** Body, already flattened to plain text by the caller. */
  body: string
  /** Absolute icon path, a theme icon name, or `''` for no icon. */
  icon: string
  /** Application name the platform may show in its notification centre. */
  appName: string
  /** Delivery urgency, where the platform has one. */
  urgency: 'low' | 'normal' | 'critical'
  /** How long the platform should keep the popup, in milliseconds. */
  timeoutMs: number
  /** Outcome cue key, for a backend that carries the cue inside the notification. */
  cue?: string | null
  /** Whether this delivery wants its cue; read only by sound-carrying backends. */
  withSound?: boolean
  /** Installed notification-sound name for a sound-carrying backend; empty is silent. */
  soundName?: string
  /**
   * Absolute cue file for a backend that hands the sound to the notification
   * service; empty when this delivery is silent.
   */
  cueFile?: string
}

/** What one attempt did; the caller turns this into a debug-log row. */
export interface DeliveryResult {
  /** True when the platform accepted the action. */
  ok: boolean
  /** Child exit code, when there was one. */
  code?: number | null
  /** Signal that ended the child, when one did. */
  signal?: string | null
  /** Short description of a failure, or of why nothing happened. */
  detail?: string
  /** True when this platform has no way to perform the action at all. */
  unsupported?: boolean
}

/** Per-call knobs; the Linux backend is the only one that reads any of them. */
export interface BackendOptions {
  /** Linux only: the `notify-send` executable to run. */
  command?: string
}

/**
 * Which cue file format a backend can play.
 *
 * `any` means the consumer handles the shipped `.ogg` files; `wav` means it
 * only understands uncompressed audio, so the caller resolves a `.wav` sibling
 * when one exists.
 */
export type CueFormat = 'any' | 'wav'

/** Everything the Host half needs from an operating system. */
export interface DesktopBackend {
  /** Which platform this instance implements. */
  readonly id: PlatformId
  /** The cue format this platform can play. */
  readonly cueFormat: CueFormat
  /**
   * True when `notify` delivers the cue together with the notification, so the
   * platform (not the plugin) decides whether Focus silences it and the caller
   * must not play a cue separately.
   */
  readonly soundInNotification?: boolean
  /**
   * Install the resolved cue files where this platform can name them, once per
   * activation, and return the name each outcome plays. Only a platform that
   * carries the cue inside its notification under a name implements it (macOS
   * today: `platform/darwin/sounds.ts`); every other backend omits it and the
   * caller passes no sound names.
   */
  installCues?(cues: CueFiles): CueSounds
  /**
   * Resolve the configured icons once per activation, for a platform that can
   * show a custom one (the freedesktop daemon, implemented in
   * `platform/linux/icons.ts`). A backend that omits this shows no icon at all.
   */
  prepareIcons?(settings: IconSettings, packageDir: string): IconResolver
  /** Raise one popup; never throws. */
  notify(request: NotificationRequest, options: BackendOptions): Promise<DeliveryResult>
  /**
   * Play one cue file; never throws. A backend that carries the cue inside
   * its notification (`soundInNotification`) omits it, because the platform
   * plays the sound at the volume it owns.
   */
  playCue?(file: string, options: BackendOptions): Promise<DeliveryResult>
  /** Kill every child this backend still owns; called when the plugin unloads. */
  dispose(): void
}
