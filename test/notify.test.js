import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  Config,
  DEFAULTS,
  FALLBACK_TITLE,
  NOTIFICATION_TEXT,
  notificationArgs,
  DECISION_REMINDER,
  NOTIFY_GUIDANCE,
  composeNotification,
  createOptionSource,
  oneLine,
  pickPlayer,
  planNotification,
  playerArgs,
  resolveIcon,
  resolveOptions,
  resolveSound,
  notificationText,
  textOf,
  truncate,
} from '../dist/index.js'
import { installNotificationSounds } from '../dist/cues.js'

/** The plugin's copy in the two languages, as a caller writes from it. */
const zh = notificationText('zh')
const en = notificationText('en')

/**
 * Call one row of the copy: string rows are their own value, formatter rows are
 * called with arguments that exercise every slot.
 */
function say(row) {
  if (typeof row !== 'function') return row
  return row({ tool: 'bash', reason: '要执行删除', level: 'success', sound: true })
}

test('both languages carry every notification sentence, and they differ', () => {
  for (const [key, pair] of Object.entries(NOTIFICATION_TEXT)) {
    const chinese = say(pair.zh)
    const english = say(pair.en)
    assert.equal(typeof chinese, 'string', `${key} is text in Chinese`)
    assert.ok(chinese.trim() !== '', `${key} is written in Chinese`)
    assert.ok(english.trim() !== '', `${key} is written in English`)
    assert.notEqual(english, chinese, `${key} is actually translated`)
  }
})

test('the shipped Chinese copy is the established wording', () => {
  assert.equal(zh.blocked, '需要你的输入才能继续')
  assert.equal(zh.maxTokens, '输出达到长度上限，回合被截断')
  assert.equal(zh.errorFallback, '回合因错误结束')
  assert.equal(zh.questionFallback, 'DSH 在等你的回答')
  assert.equal(zh.approvalFallback, '等你批准工具调用')
  assert.equal(zh.approval({ tool: 'bash', reason: '要执行删除' }), '工具：bash；要执行删除')
  assert.equal(zh.approval({ tool: 'bash', reason: '' }), '工具：bash', 'a missing reason keeps the tool alone')
  assert.equal(zh.approval({ tool: '', reason: '' }), '', 'nothing named means the caller falls back')
})

test('the English copy names the same things', () => {
  assert.equal(en.blocked, 'Waiting for your input to continue')
  assert.equal(en.maxTokens, 'Output hit the length limit and the turn was cut off')
  assert.equal(en.errorFallback, 'The turn ended with an error')
  assert.equal(en.questionFallback, 'DSH is waiting for your answer')
  assert.equal(en.approval({ tool: 'bash', reason: 'delete 3 files' }), 'bash — delete 3 files')
})

test('resolveOptions keeps defaults and ignores malformed overrides', () => {
  assert.deepEqual(resolveOptions(undefined), DEFAULTS)
  assert.deepEqual(resolveOptions(null), DEFAULTS)
  const options = resolveOptions({
    enabled: false,
    soundEnabled: false,
    titleCompleted: '搞定',
    notifyOnError: 'yes',
    detailMaxChars: -3,
    unknownKey: 1,
  })
  assert.equal(options.enabled, false)
  assert.equal(options.soundEnabled, false)
  assert.equal(options.titleCompleted, '搞定')
  assert.equal(options.notifyOnError, true, 'non-boolean override falls back')
  assert.equal(options.detailMaxChars, DEFAULTS.detailMaxChars, 'negative override falls back')
  assert.equal('unknownKey' in options, false)
})

test('textOf joins only text blocks', () => {
  assert.equal(textOf(undefined), '')
  assert.equal(textOf('nope'), '')
  assert.equal(
    textOf([
      { type: 'text', text: 'a' },
      { type: 'image', data: 'x' },
      { type: 'text', text: 'b' },
    ]),
    'ab',
  )
})

test('oneLine collapses whitespace and drops control characters', () => {
  assert.equal(oneLine('  a\n\n b\tc  '), 'a b c')
  assert.equal(oneLine('\u0000x\u0007'), 'x')
  assert.equal(oneLine(undefined), '')
})

test('truncate respects a character budget', () => {
  assert.equal(truncate('abc', 5), 'abc')
  assert.equal(truncate('abcdef', 3), 'abc…')
  assert.equal(truncate('😀😀😀😀', 2), '😀😀…')
})

test('a completed turn carries the last reply and the session label', () => {
  const options = resolveOptions({})
  const plan = planNotification(
    { kind: 'completed' },
    { label: '把 dotfiles 同步到另一台机器', detail: '已经装好了，重启后生效。' },
    options,
    zh,
  )
  assert.deepEqual(plan, {
    title: '把 dotfiles 同步到另一台机器',
    body: '已经装好了，重启后生效。',
    sound: 'completed',
  })
})

test('a completed turn with no reply still notifies', () => {
  const plan = planNotification({ kind: 'completed' }, { label: '', detail: '' }, resolveOptions({}), zh)
  assert.equal(plan.body, '')
  assert.equal(plan.title, FALLBACK_TITLE, 'a nameless Session still gets a headline')
})

test('an error turn reports the failure message', () => {
  const plan = planNotification(
    { kind: 'error', error: { message: 'provider 500' } },
    { label: 'job', detail: 'ignore me' },
    resolveOptions({}),
    zh,
  )
  assert.equal(plan.title, 'job')
  assert.equal(plan.body, 'provider 500')
  assert.equal(plan.sound, 'error', 'a failure has its own cue and icon')
})

test('attention outcomes use their fixed explanations', () => {
  const options = resolveOptions({})
  const blocked = planNotification({ kind: 'blocked' }, { label: '', detail: '' }, options, zh)
  assert.equal(blocked.title, FALLBACK_TITLE)
  assert.equal(blocked.body, '需要你的输入才能继续')
  assert.equal(blocked.sound, 'attention')
  const capped = planNotification({ kind: 'max-tokens' }, { label: '', detail: '' }, options, zh)
  assert.equal(capped.body, '输出达到长度上限，回合被截断')
})

test('the same outcomes are written in English for an English activation', () => {
  const options = resolveOptions({})
  const blocked = planNotification({ kind: 'blocked' }, { label: '', detail: '' }, options, en)
  assert.equal(blocked.body, 'Waiting for your input to continue')
  assert.equal(blocked.sound, 'attention', 'the cue does not depend on the language')
  const capped = planNotification({ kind: 'max-tokens' }, { label: '', detail: '' }, options, en)
  assert.equal(capped.body, 'Output hit the length limit and the turn was cut off')
})

test('a failure with no message falls back to the language’s own sentence', () => {
  const snapshot = { label: 'job', detail: '' }
  assert.equal(planNotification({ kind: 'error' }, snapshot, resolveOptions({}), zh).body, '回合因错误结束')
  assert.equal(planNotification({ kind: 'error' }, snapshot, resolveOptions({}), en).body, 'The turn ended with an error')
  // A message the Host supplied is the Host's text, not the plugin's copy.
  const failed = planNotification({ kind: 'error', error: { message: 'provider 500' } }, snapshot, resolveOptions({}), en)
  assert.equal(failed.body, 'provider 500')
})

test('a pinned title replaces the Session title; empty keeps it', () => {
  const snapshot = { label: '修 notify 插件', detail: '好了' }
  const pinned = planNotification({ kind: 'completed' }, snapshot, resolveOptions({ titleCompleted: 'DSH 完成工作' }), zh)
  assert.equal(pinned.title, 'DSH 完成工作', 'the configured headline wins')
  assert.equal(planNotification({ kind: 'error' }, snapshot, resolveOptions({}), zh).title, '修 notify 插件')
})

test('disabled outcomes stay silent', () => {
  const options = resolveOptions({})
  assert.equal(planNotification({ kind: 'aborted' }, { label: '', detail: '' }, options, zh), null)
  assert.equal(planNotification({ kind: 'interrupted' }, { label: '', detail: '' }, options, zh), null)
  assert.equal(planNotification({ kind: 'forked' }, { label: '', detail: '' }, options, zh), null)
  assert.equal(planNotification(undefined, { label: '', detail: '' }, options, zh), null)
  assert.equal(
    planNotification({ kind: 'completed' }, { label: '', detail: '' }, resolveOptions({ notifyOnCompleted: false }), zh),
    null,
  )
})

test('argv terminates options before the body', () => {
  const options = resolveOptions({ timeoutMs: 4321.7, urgency: 'critical' })
  assert.deepEqual(notificationArgs(options, { title: 'T', body: '-x', icon: 'ignored' }, '/icons/dsh.png'), [
    '-a', DEFAULTS.appName, '-u', 'critical', '-t', '4321', '-i', '/icons/dsh.png', '--', 'T', '-x',
  ])
  assert.deepEqual(notificationArgs(resolveOptions({}), { title: 'T', body: 'B' }, ''), [
    '-a', DEFAULTS.appName, '-u', DEFAULTS.urgency, '-t', String(DEFAULTS.timeoutMs), '--', 'T', 'B',
  ])
})

test('a theme name resolves to the largest installed PNG', () => {
  const dataHome = mkdtempSync(join(tmpdir(), 'dsh-attentive-'))
  for (const size of ['48x48', '256x256', '16x16']) {
    mkdirSync(join(dataHome, 'icons', 'hicolor', size, 'apps'), { recursive: true })
    writeFileSync(join(dataHome, 'icons', 'hicolor', size, 'apps', 'dsh-harness.png'), '')
  }
  assert.equal(
    resolveIcon('dsh-harness', tmpdir(), dataHome),
    join(dataHome, 'icons', 'hicolor', '256x256', 'apps', 'dsh-harness.png'),
  )
  assert.equal(resolveIcon('no-such-icon', tmpdir(), dataHome), 'no-such-icon', 'unresolved names pass through')
})

test('an absolute or package-relative path is used only when it exists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-attentive-'))
  mkdirSync(join(dir, 'icons'))
  writeFileSync(join(dir, 'icons', 'ok.png'), '')
  const file = join(dir, 'icon.png')
  writeFileSync(file, '')
  assert.equal(resolveIcon(file), file)
  assert.equal(resolveIcon('icons/ok.png', dir), join(dir, 'icons', 'ok.png'), 'relative paths resolve in the package')
  assert.equal(resolveIcon(join(dir, 'missing.png')), '')
  assert.equal(resolveIcon(''), '')
  assert.equal(resolveIcon(undefined), '')
})

test('a sound resolves against the package directory or an absolute path', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-attentive-'))
  mkdirSync(join(dir, 'sounds'))
  writeFileSync(join(dir, 'sounds', 'bounce.ogg'), '')
  assert.equal(resolveSound('sounds/bounce.ogg', dir), join(dir, 'sounds', 'bounce.ogg'))
  assert.equal(resolveSound(join(dir, 'sounds', 'bounce.ogg'), dir), join(dir, 'sounds', 'bounce.ogg'))
  assert.equal(resolveSound('sounds/missing.ogg', dir), '', 'a missing file disables the sound')
  assert.equal(resolveSound('', dir), '')
  assert.equal(resolveSound(undefined, dir), '')
})

test('installNotificationSounds copies cues under stable per-outcome names', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-attentive-install-'))
  const source = join(dir, 'src')
  mkdirSync(source)
  const completed = join(source, 'bounce.wav')
  const attention = join(source, 'spring.wav')
  writeFileSync(completed, 'completed')
  writeFileSync(attention, 'attention')
  const names = installNotificationSounds({ completed, attention, error: '' }, join(dir, 'Sounds'))
  assert.deepEqual(names, {
    completed: 'dsh-attentive-completed',
    attention: 'dsh-attentive-attention',
    error: '',
  })
  assert.equal(existsSync(join(dir, 'Sounds', 'dsh-attentive-completed.wav')), true)
  assert.equal(readFileSync(join(dir, 'Sounds', 'dsh-attentive-completed.wav'), 'utf8'), 'completed')
})

test('installNotificationSounds falls back to system sounds on failure', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-attentive-install-fail-'))
  const wav = join(dir, 'ok.wav')
  const ogg = join(dir, 'bounce.ogg')
  const blocked = join(dir, 'blocked')
  writeFileSync(wav, 'wav')
  writeFileSync(ogg, 'ogg')
  writeFileSync(blocked, 'this is a file, not a directory')
  const names = installNotificationSounds({ completed: wav, attention: ogg, error: '' }, blocked)
  assert.deepEqual(names, { completed: 'Glass', attention: 'Ping', error: '' })
})

test('each known player gets its own flags and volume', () => {
  assert.deepEqual(playerArgs('paplay', '/s.ogg'), ['--volume=65536', '/s.ogg'], 'playerArgs defaults to full volume')
  assert.deepEqual(playerArgs('paplay', '/s.ogg', 0.5), ['--volume=32768', '/s.ogg'])
  assert.deepEqual(playerArgs('pw-play', '/s.ogg', 0.8), ['--volume=0.80', '/s.ogg'])
  assert.deepEqual(playerArgs('ffplay', '/s.ogg', 0.6), [
    '-nodisp', '-autoexit', '-loglevel', 'quiet', '-volume', '60', '/s.ogg',
  ])
  assert.deepEqual(playerArgs('mpv', '/s.ogg', 0.7), ['--no-video', '--really-quiet', '--volume=70', '/s.ogg'])
  assert.deepEqual(playerArgs('aplay', '/s.wav'), ['-q', '/s.wav'], 'aplay has no volume flag')
  assert.deepEqual(playerArgs('custom-player', '/s.ogg'), ['/s.ogg'], 'unknown players get the bare file')
  assert.deepEqual(playerArgs('paplay', '/s.ogg', 7), ['--volume=65536', '/s.ogg'], 'volume is clamped')
  assert.deepEqual(playerArgs('paplay', '/s.ogg', -1), ['--volume=0', '/s.ogg'], 'volume is clamped')
})

test('the shipped per-outcome assets resolve from the package', () => {
  const packageDir = new URL('..', import.meta.url).pathname
  const options = resolveOptions({})
  for (const value of [options.icon, options.iconError, options.iconAttention]) {
    assert.ok(resolveIcon(value, packageDir).endsWith('.png'), `${value} resolves`)
  }
  for (const value of [options.sound, options.soundError, options.soundAttention]) {
    assert.ok(resolveSound(value, packageDir).endsWith('.ogg'), `${value} resolves`)
  }
})

test('the first player on PATH wins and an empty PATH is safe', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-attentive-'))
  assert.equal(pickPlayer({ PATH: dir }), '')
  writeFileSync(join(dir, 'ffplay'), '')
  writeFileSync(join(dir, 'paplay'), '')
  assert.equal(pickPlayer({ PATH: dir }), 'paplay')
  assert.equal(pickPlayer({}), '')
})

test('the shipped default volume is 85% of full scale', () => {
  assert.equal(DEFAULTS.volume, 0.85)
  assert.equal(DEFAULTS.soundEnabled, true, 'cue sound ships on')
  assert.deepEqual(playerArgs('paplay', '/s.ogg', DEFAULTS.volume), ['--volume=55706', '/s.ogg'])
  assert.equal(playerArgs('ffplay', '/s.ogg', DEFAULTS.volume)[5], '85')
})

test('the presence setting is a client heartbeat window, not a grace period', () => {
  assert.equal(DEFAULTS.presenceWindowMs, 1500, 'a 1 s heartbeat with 1.5 s of tolerance')
  assert.equal('presenceGraceMs' in DEFAULTS, false, 'the old read-position grace period is gone')
  assert.equal(resolveOptions({ presenceWindowMs: 20 }).presenceWindowMs, 20, 'a hand-edited profile may shorten it for tests')
  assert.equal(resolveOptions({ presenceWindowMs: -1 }).presenceWindowMs, 1500, 'a negative window falls back')
})

test('the activity hold window is a client-only setting with a 6 s default', () => {
  assert.equal(DEFAULTS.activityHoldMs, 6000, 'the browser half holds "watching" for 6 s by default')
  // `Config` is undefined under bare `node --test` (no DSH installation), so the
  // schema is not asserted here. On the Host a volatile field arrives as a
  // reference object, not a number: resolveOptions must follow it to the live
  // value instead of silently falling back to the default.
  const options = resolveOptions({ activityHoldMs: { get: () => 3000 } })
  assert.equal(options.activityHoldMs, 3000, 'a volatile reference resolves to the value it holds')
})

test('resolveOptions follows live Config references and validates their values', () => {
  assert.equal(resolveOptions({ activityHoldMs: { get: () => 60000 } }).activityHoldMs, 60000)
  assert.equal(resolveOptions({ notifyOnError: { get: () => false } }).notifyOnError, false)
  assert.equal(resolveOptions({ volume: { get: () => 0.5 } }).volume, 0.5)
  assert.equal(resolveOptions({ language: { get: () => 'en' } }).language, 'en')
  // A reference is checked like a plain value: a bad value falls back.
  assert.equal(resolveOptions({ activityHoldMs: { get: () => 'soon' } }).activityHoldMs, DEFAULTS.activityHoldMs)
  assert.equal(resolveOptions({ notifyOnError: { get: () => 'no' } }).notifyOnError, true)
  assert.equal(resolveOptions({ volume: { get: () => -1 } }).volume, DEFAULTS.volume)
  // A reference that throws is absent, not fatal.
  const throwing = { get: () => { throw new Error('gone') } }
  assert.equal(resolveOptions({ presenceWindowMs: throwing }).presenceWindowMs, DEFAULTS.presenceWindowMs)
  assert.equal(resolveOptions({ activityHoldMs: {} }).activityHoldMs, DEFAULTS.activityHoldMs)
})

test('createOptionSource re-reads the live fields on every call', () => {
  let volume = 0.85
  let notifyOnError = true
  const source = createOptionSource({
    volume: { get: () => volume },
    notifyOnError: { get: () => notifyOnError },
  })
  assert.equal(source.current().volume, 0.85)
  assert.equal(source.current().notifyOnError, true)
  volume = 0.25
  notifyOnError = false
  assert.equal(source.current().volume, 0.25, 'a settings write is visible at once')
  assert.equal(source.current().notifyOnError, false)
  // Ordinary values resolve the same way every time, and a bare config is safe.
  assert.equal(source.current().command, DEFAULTS.command)
  assert.equal(createOptionSource(undefined).current().volume, DEFAULTS.volume)
  assert.equal(createOptionSource(undefined).current().debugPresence, false)
})

test('debugPresence is a defaulted option and a live Host field', () => {
  assert.equal(DEFAULTS.debugPresence, false)
  assert.equal(resolveOptions({ debugPresence: true }).debugPresence, true)
  assert.equal(resolveOptions({ debugPresence: { get: () => true } }).debugPresence, true)
  // `Config` only exists inside a DSH installation; bare `node --test` omits it.
  if (Config !== undefined) {
    const json = Config.toJSON()
    const root = json.refs?.[json.uid] ?? json
    const field = root.dict?.debugPresence ?? root.properties?.debugPresence
    const node = typeof field === 'number' ? json.refs[field] : field
    assert.ok(node, 'the schema declares debugPresence')
    assert.equal(node.meta?.volatile, true, 'and the page half receives it live')
  }
})

test('the connector options are defaulted and live too', () => {
  assert.equal(DEFAULTS.feishuSend, false, 'the extra channel is opt-in')
  assert.equal(DEFAULTS.feishuTarget, '', 'empty means the signed-in account')
  // The Host passes volatile fields as references; both must resolve in place.
  assert.equal(resolveOptions({ feishuSend: { get: () => true } }).feishuSend, true)
  assert.equal(resolveOptions({ feishuTarget: { get: () => 'oc_123' } }).feishuTarget, 'oc_123')
  // And a wrong type still falls back instead of failing activation.
  assert.equal(resolveOptions({ feishuSend: 'yes' }).feishuSend, false)
  assert.equal(resolveOptions({ feishuTarget: 5 }).feishuTarget, '')
  if (Config !== undefined) {
    const json = Config.toJSON()
    const root = json.refs?.[json.uid] ?? json
    for (const key of ['feishuSend', 'feishuTarget']) {
      const field = root.dict?.[key] ?? root.properties?.[key]
      const node = typeof field === 'number' ? json.refs[field] : field
      assert.ok(node, `the schema declares ${key}`)
      assert.equal(node.meta?.volatile, true, `${key} applies without a reload`)
    }
  }
})

test('each slot keeps its default unless the lead writes one', () => {
  const planned = { title: '修 dotfiles 的 notify 插件', body: '改完了 47 项测试全过', sound: 'completed' }
  assert.deepEqual(composeNotification(planned, {}, planned.sound), planned, 'no override: both defaults')
  assert.deepEqual(composeNotification(planned, { title: '', body: '' }, planned.sound), planned, 'empty strings mean default')
  assert.deepEqual(composeNotification(planned, { title: '索引已重建' }, 'error'), {
    title: '索引已重建',
    body: '改完了 47 项测试全过',
    sound: 'error',
  }, 'a title alone keeps the default body and takes the lead cue')
  assert.deepEqual(composeNotification(planned, { body: '共 4210 个文件' }, 'success'), {
    title: '修 dotfiles 的 notify 插件',
    body: '共 4210 个文件',
    sound: 'success',
  }, 'a body alone keeps the Session title')
  assert.deepEqual(composeNotification(null, { body: '## 结论\n**全过**' }, 'error'), {
    title: FALLBACK_TITLE,
    body: '结论 全过',
    sound: 'error',
  }, 'without a plan the slots fall back to the last headline and the plan cue decides the rest')
})

test('the standing guidance demands a per-turn decision', () => {
  assert.match(NOTIFY_GUIDANCE, /Every turn ends with a notification decision/)
  assert.match(NOTIFY_GUIDANCE, /skip: true/)
  assert.match(NOTIFY_GUIDANCE, /one desktop popup/)
  assert.match(DECISION_REMINDER, /Notification decision pending/)
  assert.match(DECISION_REMINDER, /call `notify` with the result/)
})

test('the guidance tells the model to call every turn, not to judge', () => {
  assert.match(NOTIFY_GUIDANCE, /call it\s+every turn/)
  assert.match(NOTIFY_GUIDANCE, /presence detection decide/)
  assert.match(NOTIFY_GUIDANCE, /How: call it once per turn/)
  assert.match(NOTIFY_GUIDANCE, /a repeat call replaces the previous one/)
  assert.match(NOTIFY_GUIDANCE, /the user's next action/)
  assert.match(NOTIFY_GUIDANCE, /one short sentence/)
  assert.ok(NOTIFY_GUIDANCE.length < 1000, 'the guidance stays a short when/how note')
  assert.match(DECISION_REMINDER, /before your final answer/)
  assert.ok(DECISION_REMINDER.length < 120, 'the reminder stays one short line')
})
