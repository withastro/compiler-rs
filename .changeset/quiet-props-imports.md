---
"@astrojs/astro2tsx": patch
---

Fixes generated TSX that failed to type-check when a component imported a value or namespace under the name `Props`, such as `import Props from './Props.astro'` or `import * as Props from './types'`. Only named imports and `type` default imports of `Props` are used as the props type now. Other bindings fall back to `Record<string, any>`.
