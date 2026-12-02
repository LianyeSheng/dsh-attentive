/**
 * Inject the shared bilingual runtime into the static client bundle.
 *
 * The browser half is a classic script: it cannot import a runtime module. The
 * generic helpers live in `src/i18n.ts`; after tsc, this step copies the
 * compiled helpers into `dist/client.js` (the copy itself is not text) and keeps
 * the bundle a classic script. The panel copy is not injected: `client.ts` owns
 * its own `UI_TEXT` table and compiles with the client.
 */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'

const START = '/* dsh-attentive: injected i18n runtime */'
const END = '/* dsh-attentive: end injected i18n runtime */'
const sourcePath = new URL('../dist/i18n.js', import.meta.url)
const clientPath = new URL('../dist/client.js', import.meta.url)

// The Host declarations import shared types from './i18n.types.js'; copy the
// input declaration so the published dist resolves the type chain.
copyFileSync(
  new URL('../src/i18n.types.d.ts', import.meta.url),
  new URL('../dist/i18n.types.d.ts', import.meta.url),
)

// The compiled helpers must be dependency-free; the build strips the `export`
// keywords and runs the functions in the client's script scope.
let runtime = readFileSync(sourcePath, 'utf8').replace(/^export /gm, '')
if (/^(?:import|export)\s/m.test(runtime)) {
  throw new Error('build-client-copy: dist/i18n.js still has a top-level import/export')
}
if (/\brequire\s*\(/.test(runtime)) {
  throw new Error('build-client-copy: dist/i18n.js must stay dependency-free')
}
if (!/^function localizeText\b/m.test(runtime) || !/^function resolveLocale\b/m.test(runtime)) {
  throw new Error('build-client-copy: dist/i18n.js is missing localizeText/resolveLocale')
}
runtime = runtime.trimEnd()

const source = readFileSync(clientPath, 'utf8')
let body = source
if (body.startsWith(START)) {
  const end = body.indexOf(END)
  if (end === -1) throw new Error('build-client-copy: previous runtime block has no end marker')
  body = body.slice(end + END.length).replace(/^\n/, '')
}

// The type-only import makes the source a module for type checking, so tsc
// appends `export {};` to preserve module semantics. The built client must stay
// a classic script; drop that marker and reject any other top-level import or
// export (a runtime import would break the module loader).
body = body.replace(/\nexport \{\};\s*$/, '\n')
if (/^(?:import|export)\s/m.test(body)) {
  throw new Error('build-client-copy: dist/client.js still has a runtime import/export')
}

const payload = `${START}\n${runtime}\n${END}\n`
writeFileSync(clientPath, payload + body)
console.error(`build-client-copy: injected ${runtime.length} bytes of i18n runtime into dist/client.js`)
