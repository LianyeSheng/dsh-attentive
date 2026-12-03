/**
 * Choose the backend for the platform the Host runs on.
 *
 * The process platform is the only input: a DSH profile is one machine, so the
 * choice is made once per activation and never switches at runtime. An unknown
 * platform (a BSD, say) gets the Linux backend, which is the closest thing to a
 * portable POSIX implementation and reports its failures honestly.
 */

import { createDarwinBackend } from './darwin.ts'
import { createLinuxBackend } from './linux.ts'
import { createWindowsBackend } from './win32.ts'
import type { DesktopBackend } from './types.ts'

export * from './types.ts'
export { createDarwinBackend } from './darwin.ts'
export { createLinuxBackend } from './linux.ts'
export { createWindowsBackend } from './win32.ts'

/** Per-activation inputs a platform backend may need. */
export interface BackendSelection {
  /** Package root, so the macOS backend can find its bundled helper binary. */
  packageDir?: string
}

/**
 * Create the desktop backend for one platform.
 *
 * @param platform - a Node `process.platform` value; defaults to this process's.
 * @param selection - optional per-activation paths; the Host passes the package root.
 * @returns the backend for that platform.
 */
export function createBackend(platform: string = process.platform, selection: BackendSelection = {}): DesktopBackend {
  switch (platform) {
    case 'darwin':
      return createDarwinBackend({ packageDir: selection.packageDir })
    case 'win32':
      return createWindowsBackend()
    default:
      return createLinuxBackend()
  }
}
