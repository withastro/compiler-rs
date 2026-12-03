import { readFileSync, writeFileSync } from 'node:fs';

const bindingPath = new URL('./index.js', import.meta.url);
let content = readFileSync(bindingPath, 'utf-8');

function patch(anchor, replacer) {
  if (!content.includes(anchor)) {
    throw new Error(`patch-binding.js: anchor not found: ${JSON.stringify(anchor)}`);
  }
  content = content.replace(anchor, replacer);
}

// Skip the native load when NAPI_RS_FORCE_WASI is 'true' or 'error', so a
// native binary that crashes on load (SIGILL) is never initialised.
patch(
  '\nnativeBinding = requireNative()\n',
  `
if (process.env.NAPI_RS_FORCE_WASI !== 'true' && process.env.NAPI_RS_FORCE_WASI !== 'error') {
  nativeBinding = requireNative()
}
`,
);

patch(
  '\nif (!nativeBinding) {',
  (s) =>
    `
if (!nativeBinding && process.env.NAPI_RS_FORCE_WASI === 'true') {
  nativeBinding = requireNative()
}

if (!nativeBinding && globalThis.process?.versions?.['webcontainer']) {
  try {
    nativeBinding = require('./webcontainer-fallback.cjs');
  } catch (err) {
    loadErrors.push(err)
  }
}
` + s,
);

writeFileSync(bindingPath, content);
