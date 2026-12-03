import { readFileSync, writeFileSync } from 'node:fs';

const bindingPath = new URL('./index.js', import.meta.url);
let content = readFileSync(bindingPath, 'utf-8');

function patch(anchor, replacer) {
  if (!content.includes(anchor)) {
    throw new Error(`patch-binding.js: anchor not found: ${JSON.stringify(anchor)}`);
  }
  content = content.replace(anchor, replacer);
}

// NAPI-RS's generated loader already skips the native load (and retries it
// after a failed WASI load) when NAPI_RS_FORCE_WASI is 'true' or 'error'.
// The only customization left for this package is the WebContainer fallback.
patch(
  '\nif (!nativeBinding) {',
  (s) =>
    `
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
