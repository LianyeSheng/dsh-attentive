/**
 * dsh-attentive platform layer: the macOS and Windows backends.
 *
 * Nothing here may reach a real desktop, on any machine: the pure builders are
 * asserted directly, and every spawn goes through a fake executable created
 * under `SCRATCH`. That is exactly why both backends take their executable
 * names as arguments, and why no test names a system command such as
 * `/bin/true` or `/bin/false` — macOS keeps those in `/usr/bin`.
 *
 * Sources are imported straight from `src/`, which Node 22.18 and newer load by
 * stripping the type annotations — the same files `tsc` compiles into `dist/`.
 */
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import { createDarwinBackend } from '../src/platform/darwin/index.ts'
import { appleScriptFor, escapeAppleScript } from '../src/platform/darwin/script.ts'
import { createBackend, createLinuxBackend } from '../src/platform/index.ts'
import { executableName } from '../src/platform/executable.ts'
import { createWindowsBackend } from '../src/platform/win32/index.ts'
import {
  escapeXml, powerShellQuote, soundPlayerCommand, toastScript,
} from '../src/platform/win32/script.ts'

/** Scratch directory for the fake executables; removed after the last test. */
const SCRATCH = mkdtempSync(join(tmpdir(), 'dsh-attentive-platform-'))

/** Distinguishes fake executables written by one test run. */
let counter = 0

after(() => {
  rmSync(SCRATCH, { recursive: true, force: true })
})

/**
 * Write one throwaway shell script and return its path.
 *
 * @param {string} body - shell body, without the shebang.
 * @returns {string} absolute path of an executable script.
 */
function fake(body) {
  const path = join(SCRATCH, `fake-${counter++}.sh`)
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
  return path
}

/**
 * A fake command that records its own argv next to itself and exits 0.
 *
 * `$0` is the script path, so the record lands at `<path>.args`; the real
 * backend never sees this file, it only proves which argv was built.
 *
 * @returns {string} absolute path of the recorder.
 */
function recorder() {
  // `\036` (record separator) rather than a newline: one argument is a
  // multi-line PowerShell script.
  return fake(`{ for arg in "$@"; do printf '%s\\036' "$arg"; done; } > "$0.args"`)
}

/**
 * Read what a recorder captured.
 *
 * @param {string} path - the recorder's path.
 * @returns {string[]} the argv, without the executable.
 */
function recorded(path) {
  return readFileSync(`${path}.args`, 'utf8').split('\x1e').slice(0, -1)
}

/**
 * A fake command that prints `message` on stderr and exits with `code`.
 *
 * @param {string} message - one line of stderr.
 * @param {number} code - exit code.
 * @returns {string} absolute path of the failing command.
 */
function failing(message, code) {
  return fake(`printf '%s\\n' '${message}' >&2\nexit ${code}`)
}

/** A fake command that exits 0 and prints nothing. */
function succeeding() {
  return fake('exit 0')
}

/** A fake command that exits with `code` and prints nothing. */
function quietlyFailing(code = 1) {
  return fake(`exit ${code}`)
}

/** One notification the way the Host hands it to a backend. */
const REQUEST = {
  title: 'Sync config files',
  body: 'Done: all 73 checks passed.',
  icon: '/path/to/icons/ok.png',
  appName: 'DeepSeek Harness',
  urgency: 'normal',
  timeoutMs: 8000,
}

// ---------------------------------------------------------------------------
// macOS: pure builders
// ---------------------------------------------------------------------------

test('escapeAppleScript doubles backslashes and quotes', () => {
  assert.equal(escapeAppleScript(String.raw`C:\notes`), String.raw`C:\\notes`)
  assert.equal(escapeAppleScript('say "hi"'), String.raw`say \"hi\"`)
  assert.equal(escapeAppleScript(String.raw`"a\b"`), String.raw`\"a\\b\"`)
  assert.equal(escapeAppleScript('plain'), 'plain')
})

test('escapeAppleScript flattens line breaks into one space', () => {
  assert.equal(escapeAppleScript('one\ntwo'), 'one two')
  assert.equal(escapeAppleScript('one\r\ntwo'), 'one two')
  assert.equal(escapeAppleScript('one\n\ntwo\rthree'), 'one two three')
  assert.equal(escapeAppleScript('a\tb'), 'a b')
  assert.ok(!appleScriptFor(REQUEST).includes('\n'))
})

test('escapeAppleScript keeps non-ASCII text untouched', () => {
  assert.equal(escapeAppleScript('café — naïve'), 'café — naïve')
  assert.equal(escapeAppleScript('Grüße'), 'Grüße')
})

test('escapeAppleScript survives a value that is not a string', () => {
  // Defensive: the Host types this, but a backend must never throw.
  assert.equal(escapeAppleScript(undefined), '')
  assert.equal(escapeAppleScript(null), '')
})

test('appleScriptFor puts title and body in one display notification', () => {
  const script = appleScriptFor(REQUEST)
  assert.ok(script.startsWith('display notification "'))
  assert.ok(script.includes('Done: all 73 checks passed.'))
  assert.ok(script.includes('with title "Sync config files"'))
  // The app name is the only free-text slot left; macOS owns the icon.
  assert.ok(script.includes('subtitle "DeepSeek Harness"'))
  assert.ok(!script.includes('/path/to/icons/ok.png'), 'macOS notifications cannot carry an icon')
  assert.equal(script.split('\n').length, 1, 'the whole statement is one line')
})

test('appleScriptFor omits the subtitle when there is no app name', () => {
  const script = appleScriptFor({ ...REQUEST, appName: '' })
  assert.ok(!script.includes('subtitle'))
  assert.ok(script.includes('with title "Sync config files"'))
})

test('appleScriptFor escapes quotes in both slots', () => {
  const script = appleScriptFor({ ...REQUEST, title: 'He said "hi"', body: 'and \\ done' })
  assert.ok(script.includes(String.raw`with title "He said \"hi\""`))
  assert.ok(script.includes(String.raw`display notification "and \\ done"`))
})

test('appleScriptFor names the installed cue when a sound is set', () => {
  const script = appleScriptFor({ ...REQUEST, soundName: 'dsh-attentive-completed' })
  assert.ok(script.endsWith(' sound name "dsh-attentive-completed"'))
})

test('appleScriptFor omits the sound clause when the cue is silent', () => {
  assert.equal(appleScriptFor({ ...REQUEST, soundName: '' }).includes('sound name'), false)
  assert.equal(appleScriptFor(REQUEST).includes('sound name'), false)
})
// ---------------------------------------------------------------------------
// Windows: pure builders
// ---------------------------------------------------------------------------

test('powerShellQuote doubles apostrophes and keeps spaces', () => {
  assert.equal(powerShellQuote("It's"), "It''s")
  assert.equal(powerShellQuote("O'Brien's path 'x'"), "O''Brien''s path ''x''")
  assert.equal(powerShellQuote(String.raw`C:\Program Files\DSH\bounce.wav`), String.raw`C:\Program Files\DSH\bounce.wav`)
  assert.equal(powerShellQuote(undefined), '')
})

test('escapeXml turns the five XML specials into entities', () => {
  assert.equal(escapeXml(`&<>"'`), '&amp;&lt;&gt;&quot;&apos;')
  assert.equal(escapeXml('Sync & 73 checks'), 'Sync &amp; 73 checks')
  assert.equal(escapeXml(undefined), '')
})

test('toastScript carries the toast path, the balloon fallback and the app id', () => {
  const script = toastScript(REQUEST)
  assert.ok(script.includes('[Windows.UI.Notifications.ToastNotificationManager'))
  assert.ok(script.includes('ToastGeneric'))
  assert.ok(script.includes('CreateToastNotifier'))
  assert.ok(script.includes('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'))
  assert.ok(script.includes('Add-Type -AssemblyName System.Windows.Forms'))
  assert.ok(script.includes('New-Object System.Windows.Forms.NotifyIcon'))
  assert.ok(script.includes('ShowBalloonTip(8000,'))
  assert.ok(script.includes('Start-Sleep -Milliseconds 8000'))
  assert.ok(script.includes('$balloon.Dispose()'))
  assert.ok(script.includes('Sync config files'), 'the title reaches both paths')
  assert.ok(script.includes('Done: all 73 checks passed.'), 'the body reaches both paths')
})

test('toastScript XML-escapes the toast and keeps the balloon text plain', () => {
  const script = toastScript({ ...REQUEST, title: 'Done & dusted', body: '3 < 4 > 2, "quoted"' })
  // The balloon reads the PowerShell variables, so those stay literal text …
  assert.ok(script.includes("$title = 'Done & dusted'"))
  assert.ok(script.includes("$body = '3 < 4 > 2, \"quoted\"'"))
  // … while the toast's XML text nodes are entity-escaped.
  assert.ok(script.includes('<text>Done &amp; dusted</text>'))
  assert.ok(script.includes('<text>3 &lt; 4 &gt; 2, &quot;quoted&quot;</text>'))
})

test('toastScript survives an apostrophe in the text', () => {
  const script = toastScript({ ...REQUEST, title: "It's", body: "It's fine" })
  assert.ok(script.includes("$title = 'It''s'"), 'the PowerShell literal doubles the apostrophe')
  assert.ok(script.includes('<text>It&apos;s</text>'), 'the XML text node uses the entity')
  assert.ok(script.includes('<text>It&apos;s fine</text>'))
})

test('soundPlayerCommand quotes the path for PowerShell', () => {
  assert.equal(
    soundPlayerCommand(String.raw`C:\Users\me\a b.wav`),
    String.raw`(New-Object Media.SoundPlayer 'C:\Users\me\a b.wav').PlaySync()`,
  )
  assert.equal(
    soundPlayerCommand(String.raw`C:\it's here\a.wav`),
    String.raw`(New-Object Media.SoundPlayer 'C:\it''s here\a.wav').PlaySync()`,
  )
})

// ---------------------------------------------------------------------------
// macOS: the spawn path
// ---------------------------------------------------------------------------

test('darwin notify reports a successful osascript', async () => {
  const backend = createDarwinBackend({ osascript: succeeding() })
  try {
    const result = await backend.notify(REQUEST, {})
    assert.equal(result.ok, true)
    assert.equal(result.code, 0)
    assert.equal(result.detail, undefined)
  } finally {
    backend.dispose()
  }
})

test('darwin notify runs osascript -e with the display-notification script', async () => {
  const osascript = recorder()
  const backend = createDarwinBackend({ osascript })
  try {
    assert.equal((await backend.notify(REQUEST, {})).ok, true)
  } finally {
    backend.dispose()
  }
  const argv = recorded(osascript)
  assert.equal(argv[0], '-e')
  assert.ok(argv[1].startsWith('display notification "'))
  assert.ok(argv[1].includes('with title "Sync config files"'))
  assert.equal(argv.length, 2)
})

test('darwin notify reports a non-zero exit and its stderr', async () => {
  const backend = createDarwinBackend({ osascript: failing('boom', 3) })
  try {
    const result = await backend.notify(REQUEST, {})
    assert.equal(result.ok, false)
    assert.equal(result.code, 3)
    assert.equal(result.detail, 'boom')
  } finally {
    backend.dispose()
  }
})

test('darwin notify reports a quiet non-zero exit', async () => {
  const backend = createDarwinBackend({ osascript: quietlyFailing() })
  try {
    const result = await backend.notify(REQUEST, {})
    assert.equal(result.ok, false)
    assert.equal(result.code, 1)
  } finally {
    backend.dispose()
  }
})

test('darwin notify reports a missing executable instead of throwing', async () => {
  const backend = createDarwinBackend({ osascript: '/nonexistent/osascript' })
  try {
    const result = await backend.notify(REQUEST, {})
    assert.equal(result.ok, false)
    assert.equal(result.code, null)
    assert.match(result.detail ?? '', /ENOENT/)
  } finally {
    backend.dispose()
  }
})

test('darwin notify carries the cue as a sound name in the AppleScript', async () => {
  const osascript = recorder()
  const backend = createDarwinBackend({ osascript })
  try {
    assert.equal((await backend.notify({ ...REQUEST, soundName: 'dsh-attentive-completed' }, {})).ok, true)
  } finally {
    backend.dispose()
  }
  const script = recorded(osascript)[1]
  assert.ok(script.includes(' sound name "dsh-attentive-completed"'))
})

test('the darwin backend carries the cue and has no player', () => {
  const backend = createDarwinBackend({ osascript: succeeding() })
  try {
    assert.equal(backend.soundInNotification, true)
    assert.equal(backend.playCue, undefined)
  } finally {
    backend.dispose()
  }
})

test('darwin notify posts an empty body as an empty quoted string', async () => {
  const osascript = recorder()
  const backend = createDarwinBackend({ osascript })
  try {
    assert.equal((await backend.notify({ ...REQUEST, body: '' }, {})).ok, true)
  } finally {
    backend.dispose()
  }
  assert.ok(recorded(osascript)[1].includes('display notification "" with title'))
})
// ---------------------------------------------------------------------------
// Windows: the spawn path
// ---------------------------------------------------------------------------

test('win32 notify reports a successful powershell', async () => {
  const backend = createWindowsBackend({ powershell: succeeding() })
  try {
    const result = await backend.notify(REQUEST, {})
    assert.equal(result.ok, true)
    assert.equal(result.code, 0)
  } finally {
    backend.dispose()
  }
})

test('win32 notify runs one -Command script with both delivery paths', async () => {
  const powershell = recorder()
  const backend = createWindowsBackend({ powershell })
  try {
    assert.equal((await backend.notify(REQUEST, {})).ok, true)
  } finally {
    backend.dispose()
  }
  const argv = recorded(powershell)
  assert.deepEqual(argv.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'])
  assert.equal(argv.length, 6)
  assert.ok(argv[5].includes('ToastNotificationManager'))
  assert.ok(argv[5].includes('System.Windows.Forms.NotifyIcon'))
  assert.ok(argv[5].includes('Sync config files'))
})

test('win32 notify reports a failing powershell', async () => {
  const backend = createWindowsBackend({ powershell: quietlyFailing() })
  try {
    const result = await backend.notify(REQUEST, {})
    assert.equal(result.ok, false)
    assert.equal(result.code, 1)
  } finally {
    backend.dispose()
  }
})

test('win32 playCue plays a WAV through SoundPlayer', async () => {
  const powershell = recorder()
  const backend = createWindowsBackend({ powershell })
  try {
    assert.equal((await backend.playCue(String.raw`C:\Sounds\bounce.wav`, {})).ok, true)
  } finally {
    backend.dispose()
  }
  const argv = recorded(powershell)
  assert.deepEqual(argv.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command'])
  assert.equal(argv[3], String.raw`(New-Object Media.SoundPlayer 'C:\Sounds\bounce.wav').PlaySync()`)
})

test('win32 playCue falls back to the system asterisk for non-WAV cues', async () => {
  const powershell = recorder()
  const backend = createWindowsBackend({ powershell })
  try {
    assert.equal((await backend.playCue('/sounds/bounce.ogg', {})).ok, true)
  } finally {
    backend.dispose()
  }
  assert.equal(recorded(powershell)[3], '[System.Media.SystemSounds]::Asterisk.Play()')
})

test('win32 playCue reports a failing powershell', async () => {
  const backend = createWindowsBackend({ powershell: quietlyFailing() })
  try {
    const result = await backend.playCue(String.raw`C:\Sounds\bounce.wav`, {})
    assert.equal(result.ok, false)
    assert.equal(result.code, 1)
  } finally {
    backend.dispose()
  }
})

// ---------------------------------------------------------------------------
// Linux: the spawn path
// ---------------------------------------------------------------------------

test('linux notify spawns notify-send with the documented argv', async () => {
  const command = recorder()
  const backend = createLinuxBackend()
  try {
    assert.equal((await backend.notify(REQUEST, { command })).ok, true)
  } finally {
    backend.dispose()
  }
  assert.deepEqual(recorded(command), [
    '-a', 'DeepSeek Harness', '-u', 'normal', '-t', '8000', '-i', '/path/to/icons/ok.png', '--',
    'Sync config files', 'Done: all 73 checks passed.',
  ])
})

test('linux notify hands the cue to the notification service', async () => {
  const command = recorder()
  const backend = createLinuxBackend()
  try {
    assert.equal(backend.soundInNotification, true, 'the cue rides inside the popup')
    assert.equal(backend.cueFormat, 'wav', 'the daemon gets the uncompressed sibling')
    assert.equal(backend.playCue, undefined, 'no audio player is spawned')
    assert.equal(
      (await backend.notify({ ...REQUEST, withSound: true, cueFile: '/sounds/bounce.wav' }, { command })).ok,
      true,
    )
  } finally {
    backend.dispose()
  }
  const argv = recorded(command)
  const hint = argv.indexOf('--hint')
  assert.ok(hint >= 0, 'the sound travels as a freedesktop hint')
  assert.equal(argv[hint + 1], 'string:sound-file:/sounds/bounce.wav')
  assert.ok(hint < argv.indexOf('--'), 'the hint stays before the option terminator')
})

test('linux notify stays silent without a cue file or when muted', async () => {
  const withoutFile = recorder()
  const backend = createLinuxBackend()
  try {
    await backend.notify({ ...REQUEST, withSound: true, cueFile: '' }, { command: withoutFile })
  } finally {
    backend.dispose()
  }
  assert.equal(recorded(withoutFile).includes('--hint'), false, 'no cue, no hint')

  const muted = recorder()
  const second = createLinuxBackend()
  try {
    await second.notify({ ...REQUEST, withSound: false, cueFile: '/sounds/bounce.wav' }, { command: muted })
  } finally {
    second.dispose()
  }
  assert.equal(recorded(muted).includes('--hint'), false, 'muted, no hint')
})

// ---------------------------------------------------------------------------
// Lifecycle and dispatch
// ---------------------------------------------------------------------------

test('dispose kills a cue player the backend still owns', async () => {
  // `exec` keeps the shell from forking: the signalled pid is the sleeper, so
  // nothing survives holding the backend's stderr pipe open.
  const slow = fake('exec sleep 30')
  const backend = createDarwinBackend({ osascript: slow })
  const pending = backend.notify(REQUEST, {})
  // Let the child reach `sleep` before the backend is torn down.
  await new Promise((resolve) => { setTimeout(resolve, 100) })
  backend.dispose()
  const result = await pending
  assert.equal(result.ok, false)
  assert.equal(result.code, null, 'the child was signalled, not exited')
  assert.equal(result.signal, 'SIGTERM')
})

test('dispose is safe twice, and a disposed backend still works', async () => {
  const darwin = createDarwinBackend({ osascript: succeeding() })
  const windows = createWindowsBackend({ powershell: succeeding() })
  darwin.dispose()
  darwin.dispose()
  windows.dispose()
  windows.dispose()
  try {
    // The child set is drained, not retired: the backend keeps working.
    assert.equal((await darwin.notify(REQUEST, {})).ok, true)
    assert.equal((await windows.notify(REQUEST, {})).ok, true)
  } finally {
    darwin.dispose()
    windows.dispose()
  }
})

test('createBackend dispatches on the platform name', () => {
  // Passed explicitly, so the assertion does not depend on this machine.
  assert.equal(createBackend('darwin').id, 'darwin')
  assert.equal(createBackend('win32').id, 'win32')
  assert.equal(createBackend('linux').id, 'linux')
  // Unknown platforms fall back to the POSIX implementation.
  assert.equal(createBackend('freebsd').id, 'linux')
  for (const platform of ['linux', 'darwin', 'win32']) {
    const backend = createBackend(platform)
    assert.equal(backend.cueFormat, 'wav', `${platform} needs uncompressed cues`)
    backend.dispose()
  }
  const linux = createBackend('linux')
  assert.equal(linux.soundInNotification, true, 'the Linux backend carries its cue')
  linux.dispose()
})

test('executableName appends the Windows suffix only', () => {
  assert.equal(executableName('lark-cli', 'win32'), 'lark-cli.exe')
  assert.equal(executableName('lark-cli', 'linux'), 'lark-cli')
  assert.equal(executableName('lark-cli', 'darwin'), 'lark-cli')
  assert.equal(executableName('lark-cli'), process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli')
})
