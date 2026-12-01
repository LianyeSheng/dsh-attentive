import assert from 'node:assert/strict'
import test from 'node:test'

import {
  normalizeLocale,
  pick,
  readLocalePreference,
  resolveLocale,
  resolveOptions,
  resolveText,
  textFor,
  TEXT,
} from '../dist/index.js'

/**
 * The language contract: two languages, one decision per activation, and a
 * preference read that never breaks the plugin.
 */

test('a bilingual value is picked by its language', () => {
  assert.equal(pick({ zh: '甲', en: 'a' }, 'zh'), '甲')
  assert.equal(pick({ zh: '甲', en: 'a' }, 'en'), 'a')
})

test('every language tag reduces to Chinese or English', () => {
  assert.equal(normalizeLocale('zh'), 'zh')
  assert.equal(normalizeLocale('zh-CN'), 'zh')
  assert.equal(normalizeLocale('zh_Hant'), 'zh')
  assert.equal(normalizeLocale('ZH'), 'zh')
  assert.equal(normalizeLocale('en'), 'en')
  assert.equal(normalizeLocale('ja'), 'en', 'a language the plugin does not ship falls back to English')
  assert.equal(normalizeLocale(undefined), 'en')
  assert.equal(normalizeLocale(null), 'en')
})

test('the plugin setting overrides the stored preference and the environment', () => {
  const signals = { override: 'en', preference: 'zh', env: { LANG: 'zh_CN.UTF-8' } }
  assert.equal(resolveLocale(signals), 'en', 'an explicit setting wins')
  assert.equal(resolveLocale({ override: 'zh', preference: 'en', env: { LANG: 'en_US.UTF-8' } }), 'zh')
  assert.equal(resolveLocale({ override: 'auto', preference: 'zh', env: { LANG: 'en_US.UTF-8' } }), 'zh', 'auto follows DSH')
  assert.equal(resolveLocale({ override: '', preference: 'en', env: { LANG: 'zh_CN.UTF-8' } }), 'en', 'an empty setting follows DSH')
})

test('the stored preference overrides the environment', () => {
  assert.equal(resolveLocale({ preference: 'en', env: { LANG: 'zh_CN.UTF-8' } }), 'en')
  assert.equal(resolveLocale({ preference: 'zh', env: { LANG: 'en_US.UTF-8' } }), 'zh')
  assert.equal(resolveLocale({ preference: '  ', env: { LANG: 'zh_CN.UTF-8' } }), 'zh', 'a blank preference is no preference')
})

test('the environment is read most specific first', () => {
  assert.equal(resolveLocale({ env: { LC_ALL: 'zh_CN.UTF-8', LC_MESSAGES: 'en_US.UTF-8', LANG: 'en_US.UTF-8' } }), 'zh', 'LC_ALL wins')
  assert.equal(resolveLocale({ env: { LC_ALL: '', LC_MESSAGES: 'zh_CN.UTF-8', LANG: 'en_US.UTF-8' } }), 'zh', 'an empty LC_ALL falls through')
  assert.equal(resolveLocale({ env: { LC_MESSAGES: 'zh_CN.UTF-8', LANG: 'en_US.UTF-8' } }), 'zh', 'LC_MESSAGES beats LANG')
  assert.equal(resolveLocale({ env: { LANG: 'zh_CN.UTF-8' } }), 'zh')
  assert.equal(resolveLocale({ env: { LC_ALL: 'en_US.UTF-8', LANG: 'zh_CN.UTF-8' } }), 'en')
})

test('nothing known means English', () => {
  assert.equal(resolveLocale(), 'en')
  assert.equal(resolveLocale({}), 'en')
  assert.equal(resolveLocale({ override: 'auto', preference: undefined, env: {} }), 'en')
  assert.equal(resolveLocale({ env: { LANG: '' } }), 'en')
})

/**
 * Call one row of the copy: string rows are their own value, formatter rows are
 * called with arguments that exercise every slot.
 */
function say(row) {
  if (typeof row !== 'function') return row
  return row({ tool: 'bash', reason: '要执行删除', level: 'success', sound: true })
}

test('both languages carry every sentence, and they differ', () => {
  const zh = textFor('zh')
  const en = textFor('en')
  for (const key of Object.keys(TEXT)) {
    const chinese = say(zh[key])
    const english = say(en[key])
    assert.equal(typeof chinese, 'string', `${key} is text in Chinese`)
    assert.ok(chinese.trim() !== '', `${key} is written in Chinese`)
    assert.ok(english.trim() !== '', `${key} is written in English`)
    assert.notEqual(english, chinese, `${key} is actually translated`)
  }
})

test('the shipped Chinese copy is the established wording', () => {
  const zh = textFor('zh')
  assert.equal(zh.blocked, '需要你的输入才能继续')
  assert.equal(zh.maxTokens, '输出达到长度上限，回合被截断')
  assert.equal(zh.errorFallback, '回合因错误结束')
  assert.equal(zh.questionFallback, 'DSH 在等你的回答')
  assert.equal(zh.approvalFallback, '等你批准工具调用')
  assert.equal(zh.approval({ tool: 'bash', reason: '要执行删除' }), '工具：bash；要执行删除')
  assert.equal(zh.approval({ tool: 'bash', reason: '' }), '工具：bash', 'a missing reason keeps the tool alone')
  assert.equal(zh.approval({ tool: '', reason: '' }), '', 'nothing named means the caller falls back')
  assert.equal(zh.queued({ level: 'success', sound: true }), '已排队：回合结束时发送（success，带音效）')
  assert.equal(zh.queued({ level: 'error', sound: false }), '已排队：回合结束时发送（error，静音）')
  assert.equal(zh.silent(), '已排队：本回合结束时保持静默')
})

test('the English copy names the same things', () => {
  const en = textFor('en')
  assert.equal(en.blocked, 'Waiting for your input to continue')
  assert.equal(en.maxTokens, 'Output hit the length limit and the turn was cut off')
  assert.equal(en.errorFallback, 'The turn ended with an error')
  assert.equal(en.questionFallback, 'DSH is waiting for your answer')
  assert.equal(en.approval({ tool: 'bash', reason: 'delete 3 files' }), 'bash — delete 3 files')
  assert.equal(en.queued({ level: 'success', sound: true }), 'Queued: sent when the turn ends (success, with sound)')
  assert.equal(en.silent(), 'Queued: stay silent when this turn ends')
})

/** A stub Host context carrying only the services this module probes. */
function fakeContext(services) {
  return { get: (name) => services[name] }
}

test('the preference is read from the client module graph first', () => {
  const ctx = fakeContext({
    clientModules: {
      graph: () => ({ entries: [{ id: '@deepseek-ai/dsh-client-locale', config: { preference: 'zh' } }] }),
    },
    settings: { describe: () => [{ ns: 'locale', value: { preference: 'en' } }] },
  })
  assert.deepEqual(readLocalePreference(ctx), { preference: 'zh', source: 'client-modules' })
})

test('a short profile entry id names the locale row too', () => {
  const ctx = fakeContext({
    clientModules: { graph: () => ({ entries: [{ id: 'locale', config: { preference: 'zh' } }] }) },
  })
  assert.deepEqual(readLocalePreference(ctx), { preference: 'zh', source: 'client-modules' })
})

test('another plugin preference is not the language', () => {
  const ctx = fakeContext({
    clientModules: {
      graph: () => ({ entries: [{ id: '@deepseek-ai/dsh-client-ui-theme', config: { preference: 'dark' } }] }),
    },
  })
  assert.deepEqual(readLocalePreference(ctx), { preference: undefined, source: 'none' })
})

test('a locale row without a preference is no answer', () => {
  const ctx = fakeContext({
    clientModules: { graph: () => ({ entries: [{ id: '@deepseek-ai/dsh-client-locale', config: {} }] }) },
    settings: { describe: () => [{ ns: 'ui-theme', value: { preference: 'dark' } }] },
  })
  assert.deepEqual(readLocalePreference(ctx), { preference: undefined, source: 'none' })
})

test('the stored settings preference is the second home', () => {
  const ctx = fakeContext({
    settings: { describe: () => [{ ns: 'ui-theme', value: { preference: 'dark' } }, { ns: 'locale', value: { preference: 'zh' } }] },
  })
  assert.deepEqual(readLocalePreference(ctx), { preference: 'zh', source: 'settings' })
})

test('no language service at all is answered with none', () => {
  assert.deepEqual(readLocalePreference(fakeContext({})), { preference: undefined, source: 'none' })
})

test('a throwing probe falls through to the next one', () => {
  const graphFails = fakeContext({
    clientModules: { graph: () => { throw new Error('no graph yet') } },
    settings: { describe: () => [{ ns: 'locale', value: { preference: 'en' } }] },
  })
  assert.deepEqual(readLocalePreference(graphFails), { preference: 'en', source: 'settings' })

  const bothFail = fakeContext({
    clientModules: { graph: () => { throw new Error('no graph yet') } },
    settings: { describe: () => { throw new Error('no settings here') } },
  })
  assert.deepEqual(readLocalePreference(bothFail), { preference: undefined, source: 'none' }, 'probing never throws')
})

test('a malformed service is treated as absent', () => {
  const ctx = fakeContext({ clientModules: {}, settings: { describe: () => null } })
  assert.deepEqual(readLocalePreference(ctx), { preference: undefined, source: 'none' })
})

test('resolveText picks the copy for the decided language', () => {
  const ctx = fakeContext({ settings: { describe: () => [{ ns: 'locale', value: { preference: 'zh' } }] } })
  const chinese = resolveText(ctx, resolveOptions({ language: 'auto' }))
  assert.equal(chinese.locale, 'zh', 'the stored preference decides when the setting is auto')
  assert.equal(chinese.text.blocked, '需要你的输入才能继续')
  assert.equal(chinese.source, 'settings')

  const forced = resolveText(ctx, resolveOptions({ language: 'en' }))
  assert.equal(forced.locale, 'en', 'the setting still wins')
  assert.equal(forced.text.blocked, 'Waiting for your input to continue')
})

test('resolveText reads the stored preference at most once a second', () => {
  let reads = 0
  const rows = [{ ns: 'locale', value: { preference: 'zh' } }]
  const ctx = fakeContext({
    settings: {
      describe: () => {
        reads += 1
        return rows
      },
    },
  })
  assert.equal(resolveText(ctx, resolveOptions({ language: 'auto' })).locale, 'zh')
  // The stub changes, but the answer is reused while the cache is warm.
  rows[0] = { ns: 'locale', value: { preference: 'en' } }
  assert.equal(resolveText(ctx, resolveOptions({ language: 'auto' })).locale, 'zh')
  assert.equal(reads, 1, 'the settings probe ran once for both notifications')
  // A different context is never served another activation's answer.
  const other = fakeContext({ settings: { describe: () => [{ ns: 'locale', value: { preference: 'en' } }] } })
  assert.equal(resolveText(other, resolveOptions({ language: 'auto' })).locale, 'en')
})
