// Compatibility entry: `package.json` points at `dist/index.js`, but a Host
// process that resolved this path before the move to `dist/` keeps that
// resolution cached, so re-enabling the plugin there still finds this file.
// A freshly started Host resolves `dist/index.js` and never reads it.
export * from './dist/index.js'
