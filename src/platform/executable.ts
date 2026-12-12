/**
 * The executable name a program resolves to on one platform.
 *
 * Windows resolves `lark-cli` to `lark-cli.exe`; every other platform uses the
 * bare name. This lives in the platform layer so a connector above it does not
 * have to branch on `process.platform`.
 */

/**
 * @param program - the executable name without a suffix.
 * @param platform - a Node `process.platform` value; defaults to this process's.
 * @returns the name to spawn on that platform.
 */
export function executableName(program: string, platform: string = process.platform): string {
  return platform === 'win32' ? `${program}.exe` : program
}
