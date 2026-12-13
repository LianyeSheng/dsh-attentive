/**
 * Choose the backend for the platform the Host runs on.
 *
 * The process platform is the only input: a DSH profile is one machine, so the
 * choice is made once per activation and never switches at runtime. An unknown
 * platform (a BSD, say) gets the Linux backend, which is the closest thing to a
 * portable POSIX implementation and reports its failures honestly.
 *
 * Each implementation lives in its own directory below this one; everything
 * that is not shared contract or shared helper belongs there.
 */

import { createDarwinBackend } from './darwin/index.ts'
import { createLinuxBackend } from './linux/index.ts'
import { createWindowsBackend } from './win32/index.ts'
import type { DesktopBackend } from './types.ts'

export * from './types.ts'
export { createDarwinBackend } from './darwin/index.ts'
export { createLinuxBackend } from './linux/index.ts'
export { createWindowsBackend } from './win32/index.ts'

/**
 * Create the desktop backend for one platform.
 *
 * @param platform - a Node `process.platform` value; defaults to this process's.
 * @returns the backend for that platform.
 */
export function createBackend(platform: string = process.platform): DesktopBackend {
  switch (platform) {
    case 'darwin':
      return createDarwinBackend()
    case 'win32':
      return createWindowsBackend()
    default:
      return createLinuxBackend()
  }
}
