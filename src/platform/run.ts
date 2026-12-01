/**
 * Run one desktop command and report how it ended.
 *
 * Every backend shells out to the operating system and every one of them has the
 * same three needs: never throw at the caller, keep at most a few hundred bytes
 * of output for the debug log, and hand back the child so unloading the plugin
 * can kill it. This helper is that common ground; it is the only place in the
 * platform layer that touches `node:child_process`.
 */

import { spawn, type ChildProcess } from 'node:child_process'

/** How a spawned command ended. */
export interface RunResult {
  /** Exit code, or `null` when the child never started or was signalled. */
  code: number | null
  /** Signal that ended the child, if any. */
  signal: NodeJS.Signals | null
  /** Standard output, capped by the caller's request. */
  stdout: string
  /** Standard error, capped by the caller's request. */
  stderr: string
  /** Present when the process could not be started at all. */
  error?: string
}

/** How much of each stream to keep, in characters; omitted means "do not read it". */
export interface RunCapture {
  stdout?: number
  stderr?: number
}

/**
 * Spawn one command, wait for it to end, and cap what it printed.
 *
 * @param command - executable name or absolute path.
 * @param args - arguments, without the executable.
 * @param capture - how much of each stream to keep.
 * @param children - the set owning live children, so a caller can kill them later.
 * @returns how the command ended; never rejects.
 */
export function run(
  command: string,
  args: readonly string[],
  capture: RunCapture,
  children: Set<ChildProcess>,
): Promise<RunResult> {
  return new Promise((resolve) => {
    let child: ChildProcess
    try {
      child = spawn(command, [...args], {
        stdio: [
          'ignore',
          capture.stdout === undefined ? 'ignore' : 'pipe',
          capture.stderr === undefined ? 'ignore' : 'pipe',
        ],
      })
    } catch (error) {
      resolve({ code: null, signal: null, stdout: '', stderr: '', error: String(error) })
      return
    }
    children.add(child)
    let stdout = ''
    let stderr = ''
    const keep = (current: string, chunk: unknown, limit: number | undefined): string => {
      if (limit === undefined || current.length >= limit) return current
      return current + String(chunk).slice(0, limit - current.length)
    }
    child.stdout?.on('data', (chunk) => { stdout = keep(stdout, chunk, capture.stdout) })
    child.stderr?.on('data', (chunk) => { stderr = keep(stderr, chunk, capture.stderr) })
    let settled = false
    const settle = (result: RunResult) => {
      if (settled) return
      settled = true
      children.delete(child)
      resolve(result)
    }
    child.on('error', (error) => {
      settle({ code: null, signal: null, stdout, stderr, error: String(error) })
    })
    child.on('close', (code, signal) => {
      settle({ code, signal, stdout, stderr })
    })
  })
}

/**
 * Kill every child a backend is still holding.
 *
 * @param children - the set to drain; emptied afterwards.
 */
export function killAll(children: Set<ChildProcess>): void {
  for (const child of children) child.kill()
  children.clear()
}
