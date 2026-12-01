/**
 * The one interface the rest of the plugin talks to the desktop through.
 *
 * Everything that differs between operating systems stays below this line: how
 * a popup is raised, how "do not disturb" is read, and which process plays a
 * cue. The Host half above it knows nothing about `notify-send`, PowerShell or
 * `osascript`.
 *
 * The contract is deliberately promise-based and exception-free: a backend
 * either performs the action or reports why it could not, and the caller owns
 * logging. A backend never throws and never rejects.
 */

/** Platforms with a first-party implementation. */
export type PlatformId = 'linux' | 'darwin' | 'win32'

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

/** What reading "do not disturb" produced. */
export interface DndProbeResult {
  /** True only when the platform positively reported do-not-disturb on. */
  on: boolean
  /** Identity of the probe, for the debug log: `qs`, `defaults`, `reg`. */
  probe: string
  /** Present when the probe could not answer at all. */
  failure?: { code?: number | null; error?: string }
}

/** Per-call knobs; the Linux backend is the only one that reads any of them. */
export interface BackendOptions {
  /** Linux only: the `notify-send` executable to run. */
  command?: string
  /** Linux only: replace the built-in do-not-disturb probe with this executable. */
  dndCommand?: string
  /** Linux only: the audio player; empty auto-detects one on `PATH`. */
  player?: string
}

/**
 * Which cue file format a backend can play.
 *
 * `any` means the player handles the shipped `.ogg` files; `wav` means the
 * platform's player only understands uncompressed audio, so the caller resolves
 * a `.wav` sibling when one exists.
 */
export type CueFormat = 'any' | 'wav'

/** Everything the Host half needs from an operating system. */
export interface DesktopBackend {
  /** Which platform this instance implements. */
  readonly id: PlatformId
  /** The cue format this platform can play. */
  readonly cueFormat: CueFormat
  /** Raise one popup; never throws. */
  notify(request: NotificationRequest, options: BackendOptions): Promise<DeliveryResult>
  /** Read the platform's do-not-disturb state; never throws. */
  dndEnabled(options: BackendOptions): Promise<DndProbeResult>
  /** Play one cue file at a normalized volume; never throws. */
  playCue(file: string, volume: number, options: BackendOptions): Promise<DeliveryResult>
  /** Kill every child this backend still owns; called when the plugin unloads. */
  dispose(): void
}
