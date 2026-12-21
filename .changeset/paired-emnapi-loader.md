---
"@astrojs/astro2tsx": patch
---

Fixes every export of `@astrojs/astro2tsx` being `undefined` when a package manager hoists `@napi-rs/wasm-runtime` next to a different version of `@emnapi/runtime`, as happens with Bun or npm in projects that also install `sharp`. The loader now always uses the `@emnapi/core` and `@emnapi/runtime` versions this package depends on.
