/**
 * Concatenate the split client sources into the single classic script DSH loads.
 *
 * The browser half cannot import at runtime: DSH evaluates one static
 * `dist/client.js` per package. Source modules under `src/client/` are normal
 * ESM files so tsc can type-check them, then this step strips the ESM markers
 * and joins them in dependency order. The generic i18n helpers are injected
 * first, because `ui/copy.ts` calls them as globals.
 */
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const START = '/* dsh-attentive: injected i18n runtime */'
const END = '/* dsh-attentive: end injected i18n runtime */'
const root = new URL('../dist/', import.meta.url)
const clientPath = new URL('client.js', root)
const i18nPath = new URL('i18n.js', root)

// Dependency order: declarations before their callers, entry last.
const CLIENT_MODULES = [
  'client/core/constants.js',
  'client/core/helpers.js',
  'client/core/connectors.js',
  'client/core/presence.js',
  'client/core/panel-model.js',
  'client/core/panel.js',
  'client/ui/copy.js',
  'client/ui/styles.js',
  'client/ui/controls.js',
  'client/ui/sections/settings.js',
  'client/ui/sections/connectors.js',
  'client/ui/sections/notifications.js',
  'client/ui/sections/dnd.js',
  'client/ui/sections/developer.js',
  'client/ui/section.js',
]

/**
 * Strip the ESM surface from one compiled module.
 *
 * Only value imports remain after tsc: type-only imports are already erased.
 * The concatenated script shares one top-level scope, so an import that was
 * only there for type-checking has no runtime counterpart to keep.
 */
function stripModule(path) {
  const label = path.replace(/^client\//, '')
  let body = readFileSync(new URL(path, root), 'utf8')
  body = body.replace(/^import\b.*$/gm, '')
  body = body.replace(/^export\s*\{\s*\};?\s*$/gm, '')
  body = body.replace(/^export\s+/gm, '')
  if (/^(?:import|export)\b/m.test(body)) {
    throw new Error(`build-client-bundle: ${label} still has a top-level import/export`)
  }
  return body.trim()
}

/** Reject duplicate runtime declarations before the browser sees them. */
function checkDuplicates(parts) {
  const seen = new Map()
  for (const [label, body] of parts) {
    for (const match of body.matchAll(/^(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      const name = match[1]
      if (seen.has(name)) {
        throw new Error(`build-client-bundle: duplicate top-level declaration ${name} in ${seen.get(name)} and ${label}`)
      }
      seen.set(name, label)
    }
  }
}

// The shared declarations import types from ./i18n.types.js; the published dist
// needs the copied declaration for the Host's type chain.
copyFileSync(new URL('../src/i18n.types.d.ts', import.meta.url), new URL('i18n.types.d.ts', root))

let runtime = readFileSync(i18nPath, 'utf8').replace(/^export /gm, '')
if (/^(?:import|export)\s/m.test(runtime)) {
  throw new Error('build-client-bundle: dist/i18n.js still has a top-level import/export')
}
if (/\brequire\s*\(/.test(runtime)) {
  throw new Error('build-client-bundle: dist/i18n.js must stay dependency-free')
}
if (!/^function localizeText\b/m.test(runtime) || !/^function resolveLocale\b/m.test(runtime)) {
  throw new Error('build-client-bundle: dist/i18n.js is missing localizeText/resolveLocale')
}
runtime = runtime.trimEnd()

const source = readFileSync(clientPath, 'utf8')
let entry = source
if (entry.startsWith(START)) {
  const end = entry.indexOf(END)
  if (end === -1) throw new Error('build-client-bundle: previous runtime block has no end marker')
  entry = entry.slice(end + END.length).replace(/^\n/, '')
}
entry = stripModuleFromText(entry, 'client.js')

/**
 * Strip one already-read module body.
 *
 * @param body - compiled JavaScript.
 * @param label - name for error messages.
 */
function stripModuleFromText(body, label) {
  let text = body.replace(/^import\b.*$/gm, '')
  text = text.replace(/^export\s*\{\s*\};?\s*$/gm, '')
  text = text.replace(/^export\s+/gm, '')
  if (/^(?:import|export)\b/m.test(text)) {
    throw new Error(`build-client-bundle: ${label} still has a top-level import/export`)
  }
  return text.trim()
}

const parts = CLIENT_MODULES.map((path) => [path, stripModule(path)])
checkDuplicates([...parts, ['client.js', entry]])

const modules = parts
  .map(([path, body]) => `/* --- ${path} --- */\n${body}`)
  .join('\n\n')
const payload = `${START}\n${runtime}\n${END}\n${modules}\n\n/* --- client.js --- */\n${entry}\n`
if (/^(?:import|export)\b/m.test(payload.replace(`${START}\n${runtime}\n${END}\n`, ''))) {
  throw new Error('build-client-bundle: the bundle still has a top-level import/export')
}

writeFileSync(clientPath, payload)
rmSync(new URL('client/', root), { recursive: true, force: true })
if (existsSync(new URL('client/', root))) {
  throw new Error('build-client-bundle: dist/client/ intermediate output was not removed')
}
console.error(`build-client-bundle: bundled ${parts.length} modules + entry into dist/client.js`)
