/**
 * Temporary directories for the test suite.
 *
 * The general code-style contract requires tests to clean up what they create;
 * this helper gives every suite one list and one `after` cleanup instead of
 * leaving a trail of `mkdtempSync` directories behind.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const created = []

/**
 * Create a temporary directory that the suite removes afterwards.
 *
 * @param {string} prefix - the directory-name prefix.
 * @returns {string} the directory path.
 */

export function scratch(prefix) {
  const directory = mkdtempSync(join(tmpdir(), prefix))
  created.push(directory)
  return directory
}

/** Remove every directory this process created; safe to call twice. */
export function cleanupScratch() {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
}
