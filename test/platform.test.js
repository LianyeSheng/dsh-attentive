/**
 * dsh-attentive platform layer: the macOS and Windows backends.
 *
 * This machine is Linux, so nothing here may reach a real desktop: the pure
 * builders are asserted directly, and every spawn goes through a fake
 * executable created under `SCRATCH`. That is exactly why both backends take
 * their executable names as arguments.
 *
 * Sources are imported straight from `src/`, which Node 26 loads by stripping
 * the type annotations — the same files `tsc` compiles into `dist/`.
 */
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import {
  afplayArgs, appleScriptFor, createDarwinBackend, escapeAppleScript, parseDndDefaults,
} from '../src/platform/darwin.ts'
import { createBackend } from '../src/platform/index.ts'
import {
  createWindowsBackend, escapeXml, parseToastsEnabled, powerShellQuote, soundPlayerCommand, toastScript,
} from '../src/platform/win32.ts'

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
 * A fake command that prints `text` on stdout, byte for byte.
 *
 * @param {string} text - text to print, newlines and backslashes included.
 * @returns {string} absolute path of the printer.
 */
function printing(text) {
  return fake(`cat <<'DSH_EOF'\n${text}\nDSH_EOF`)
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

/** One notification the way the Host hands it to a backend. */
const REQUEST = {
  title: '修 dotfiles',
  body: '改完了，73 项全过。',
  icon: '/tmp/icons/ok.png',
  appName: 'DeepSeek Harness',
  urgency: 'normal',
  timeoutMs: 8000,
}

/** One `reg query` answer with the toasts switch at `value`. */
function regOutput(value) {
  return `HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\r\n`
    + `    NOC_GLOBAL_SETTING_TOASTS_ENABLED    REG_DWORD    ${value}\r\n\r\n`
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

test('escapeAppleScript keeps CJK text untouched', () => {
  assert.equal(escapeAppleScript('已完成，点击查看'), '已完成，点击查看')
  assert.equal(escapeAppleScript('修 dotfiles'), '修 dotfiles')
})

test('escapeAppleScript survives a value that is not a string', () => {
  // Defensive: the Host types this, but a backend must never throw.
  assert.equal(escapeAppleScript(undefined), '')
  assert.equal(escapeAppleScript(null), '')
})

test('appleScriptFor puts title and body in one display notification', () => {
  const script = appleScriptFor(REQUEST)
  assert.ok(script.startsWith('display notification "'))
  assert.ok(script.includes('改完了，73 项全过。'))
  assert.ok(script.includes('with title "修 dotfiles"'))
  // The app name is the only free-text slot left; macOS owns the icon.
  assert.ok(script.includes('subtitle "DeepSeek Harness"'))
  assert.ok(!script.includes('/tmp/icons/ok.png'), 'macOS notifications cannot carry an icon')
  assert.equal(script.split('\n').length, 1, 'the whole statement is one line')
})

test('appleScriptFor omits the subtitle when there is no app name', () => {
  const script = appleScriptFor({ ...REQUEST, appName: '' })
  assert.ok(!script.includes('subtitle'))
  assert.ok(script.includes('with title "修 dotfiles"'))
})

test('appleScriptFor escapes quotes in both slots', () => {
  const script = appleScriptFor({ ...REQUEST, title: 'He said "hi"', body: 'and \\ done' })
  assert.ok(script.includes(String.raw`with title "He said \"hi\""`))
  assert.ok(script.includes(String.raw`display notification "and \\ done"`))
})

test('afplayArgs clamps the volume to 0..1 with two decimals', () => {
  assert.deepEqual(afplayArgs('/s/bounce.wav', 0.85), ['-v', '0.85', '/s/bounce.wav'])
  assert.equal(afplayArgs('/s/bounce.wav', 2)[1], '1.00')
  assert.equal(afplayArgs('/s/bounce.wav', -1)[1], '0.00')
  assert.equal(afplayArgs('/s/bounce.wav', 0.333)[1], '0.33')
  assert.equal(afplayArgs('/s/bounce.wav', Number.NaN)[1], '1.00')
  assert.equal(afplayArgs('/s/bounce.wav', Number.POSITIVE_INFINITY)[1], '1.00')
  assert.equal(afplayArgs('/s/bounce.wav')[1], '1.00')
  assert.equal(afplayArgs('/s/bounce.wav', 0.85)[2], '/s/bounce.wav')
})

test('parseDndDefaults reads the boolean-ish tokens', () => {
  for (const on of ['1', 'true', 'TRUE', 'yes', 'on', 'enabled', ' 1 \n']) {
    assert.equal(parseDndDefaults(on), true, `${JSON.stringify(on)} is on`)
  }
  for (const off of ['0', 'false', 'no', 'off', '', 'garbage', '2', 'enabled!', 'true garbage']) {
    assert.equal(parseDndDefaults(off), false, `${JSON.stringify(off)} is not on`)
  }
  assert.equal(parseDndDefaults(undefined), false)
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
  assert.equal(escapeXml('修 dotfiles & 73 项'), '修 dotfiles &amp; 73 项')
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
  assert.ok(script.includes('修 dotfiles'), 'the title reaches both paths')
  assert.ok(script.includes('改完了，73 项全过。'), 'the body reaches both paths')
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

test('parseToastsEnabled keeps the polarity reg reports', () => {
  // REG_DWORD 0 = toasts switched off globally = Focus Assist is on.
  assert.equal(parseToastsEnabled(regOutput('0x0')), true)
  assert.equal(parseToastsEnabled(regOutput('0x1')), false)
  assert.equal(parseToastsEnabled('NOC_GLOBAL_SETTING_TOASTS_ENABLED    REG_DWORD    0'), true)
  assert.equal(parseToastsEnabled('NOC_GLOBAL_SETTING_TOASTS_ENABLED    REG_DWORD    1'), false)
  // Unreadable answers must not be read as either state.
  assert.equal(parseToastsEnabled(''), undefined)
  assert.equal(parseToastsEnabled('garbage'), undefined)
  assert.equal(parseToastsEnabled(regOutput('0x2')), undefined)
  assert.equal(parseToastsEnabled(undefined), undefined)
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
  const backend = createDarwinBackend({ osascript: '/bin/true' })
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
  assert.ok(argv[1].includes('with title "修 dotfiles"'))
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
  const backend = createDarwinBackend({ osascript: '/bin/false' })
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

test('darwin dndEnabled probes the Notification Centre preference', async () => {
  const defaults = recorder()
  const probe = createDarwinBackend({ defaults })
  try {
    await probe.dndEnabled({})
  } finally {
    probe.dispose()
  }
  assert.deepEqual(recorded(defaults), [
    '-currentHost', 'read', 'com.apple.notificationcenterui', 'doNotDisturb',
  ])

  const on = createDarwinBackend({ defaults: printing('1') })
  const off = createDarwinBackend({ defaults: printing('0') })
  const garbage = createDarwinBackend({ defaults: printing('surprise') })
  try {
    assert.deepEqual(await on.dndEnabled({}), { on: true, probe: 'defaults' })
    assert.deepEqual(await off.dndEnabled({}), { on: false, probe: 'defaults' })
    // Unreadable output is "not on": a broken probe must never mute a cue.
    assert.deepEqual(await garbage.dndEnabled({}), { on: false, probe: 'defaults' })
  } finally {
    on.dispose()
    off.dispose()
    garbage.dispose()
  }
})

test('darwin dndEnabled reports a probe failure without claiming dnd', async () => {
  const failed = createDarwinBackend({ defaults: '/bin/false' })
  const missing = createDarwinBackend({ defaults: '/nonexistent/defaults' })
  try {
    assert.deepEqual(await failed.dndEnabled({}), { on: false, probe: 'defaults', failure: { code: 1 } })
    const result = await missing.dndEnabled({})
    assert.equal(result.on, false)
    assert.equal(result.probe, 'defaults')
    assert.match(result.failure?.error ?? '', /ENOENT/)
  } finally {
    failed.dispose()
    missing.dispose()
  }
})

test('darwin playCue runs afplay -v with a clamped volume', async () => {
  const afplay = recorder()
  const backend = createDarwinBackend({ afplay })
  try {
    const result = await backend.playCue('/sounds/bounce.wav', 0.5, {})
    assert.equal(result.ok, true)
  } finally {
    backend.dispose()
  }
  assert.deepEqual(recorded(afplay), ['-v', '0.50', '/sounds/bounce.wav'])
})

test('darwin playCue reports a failing afplay', async () => {
  const backend = createDarwinBackend({ afplay: '/bin/false' })
  try {
    const result = await backend.playCue('/sounds/bounce.wav', 0.85, {})
    assert.equal(result.ok, false)
    assert.equal(result.code, 1)
  } finally {
    backend.dispose()
  }
})

test('darwin playCue beeps for a format afplay cannot decode', async () => {
  const osascript = recorder()
  // afplay is deliberately missing: reaching it would fail the call.
  const backend = createDarwinBackend({ afplay: '/nonexistent/afplay', osascript })
  try {
    assert.equal((await backend.playCue('/sounds/bounce.ogg', 0.85, {})).ok, true)
  } finally {
    backend.dispose()
  }
  assert.deepEqual(recorded(osascript), ['-e', 'beep'])
})

test('darwin playCue sends .WAV through afplay, not the beep', async () => {
  const afplay = recorder()
  const backend = createDarwinBackend({ afplay, osascript: '/nonexistent/osascript' })
  try {
    assert.equal((await backend.playCue('/sounds/bounce.WAV', 0.85, {})).ok, true)
  } finally {
    backend.dispose()
  }
  assert.equal(recorded(afplay)[0], '-v')
})

// ---------------------------------------------------------------------------
// Windows: the spawn path
// ---------------------------------------------------------------------------

test('win32 notify reports a successful powershell', async () => {
  const backend = createWindowsBackend({ powershell: '/bin/true' })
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
  assert.ok(argv[5].includes('修 dotfiles'))
})

test('win32 notify reports a failing powershell', async () => {
  const backend = createWindowsBackend({ powershell: '/bin/false' })
  try {
    const result = await backend.notify(REQUEST, {})
    assert.equal(result.ok, false)
    assert.equal(result.code, 1)
  } finally {
    backend.dispose()
  }
})

test('win32 dndEnabled queries the notifications registry value', async () => {
  const reg = recorder()
  const backend = createWindowsBackend({ reg })
  try {
    await backend.dndEnabled({})
  } finally {
    backend.dispose()
  }
  assert.deepEqual(recorded(reg), [
    'query',
    String.raw`HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Notifications\Settings`,
    '/v',
    'NOC_GLOBAL_SETTING_TOASTS_ENABLED',
  ])
})

test('win32 dndEnabled maps the toasts switch to do-not-disturb', async () => {
  const suppressed = createWindowsBackend({ reg: printing(regOutput('0x0')) })
  const allowed = createWindowsBackend({ reg: printing(regOutput('0x1')) })
  const unreadable = createWindowsBackend({ reg: printing('no such value') })
  try {
    assert.deepEqual(await suppressed.dndEnabled({}), { on: true, probe: 'reg' })
    assert.deepEqual(await allowed.dndEnabled({}), { on: false, probe: 'reg' })
    const result = await unreadable.dndEnabled({})
    assert.equal(result.on, false)
    assert.equal(result.probe, 'reg')
    assert.match(result.failure?.error ?? '', /NOC_GLOBAL_SETTING_TOASTS_ENABLED/)
  } finally {
    suppressed.dispose()
    allowed.dispose()
    unreadable.dispose()
  }
})

test('win32 dndEnabled reports a failing reg without claiming dnd', async () => {
  const failed = createWindowsBackend({ reg: '/bin/false' })
  const missing = createWindowsBackend({ reg: '/nonexistent/reg' })
  try {
    assert.deepEqual(await failed.dndEnabled({}), { on: false, probe: 'reg', failure: { code: 1 } })
    const result = await missing.dndEnabled({})
    assert.equal(result.on, false)
    assert.equal(result.probe, 'reg')
    assert.match(result.failure?.error ?? '', /ENOENT/)
  } finally {
    failed.dispose()
    missing.dispose()
  }
})

test('win32 playCue plays a WAV through SoundPlayer', async () => {
  const powershell = recorder()
  const backend = createWindowsBackend({ powershell })
  try {
    assert.equal((await backend.playCue(String.raw`C:\Sounds\bounce.wav`, 0.85, {})).ok, true)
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
    assert.equal((await backend.playCue('/sounds/bounce.ogg', 0.85, {})).ok, true)
  } finally {
    backend.dispose()
  }
  assert.equal(recorded(powershell)[3], '[System.Media.SystemSounds]::Asterisk.Play()')
})

test('win32 playCue reports a failing powershell', async () => {
  const backend = createWindowsBackend({ powershell: '/bin/false' })
  try {
    const result = await backend.playCue(String.raw`C:\Sounds\bounce.wav`, 0.85, {})
    assert.equal(result.ok, false)
    assert.equal(result.code, 1)
  } finally {
    backend.dispose()
  }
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
  const darwin = createDarwinBackend({ osascript: '/bin/true' })
  const windows = createWindowsBackend({ powershell: '/bin/true' })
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
  for (const platform of ['darwin', 'win32']) {
    const backend = createBackend(platform)
    assert.equal(backend.cueFormat, 'wav', `${platform} needs uncompressed cues`)
    backend.dispose()
  }
})
