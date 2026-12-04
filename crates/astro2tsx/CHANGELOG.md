# @astrojs/astro2tsx

## 0.1.6

### Patch Changes

- 35c6216: Updates Astro’s `oxc` fork, which fixes `parse()` returning invalid JSON for escaped tag and attribute names, and implicit fragments in expressions spanning the surrounding whitespace and closing `}`
- 477333c: Fixes generated TSX that failed to type-check when a component imported a value or namespace under the name `Props`, such as `import Props from './Props.astro'` or `import * as Props from './types'`. Only named imports and `type` default imports of `Props` are used as the props type now. Other bindings fall back to `Record<string, any>`.

## 0.1.5

### Patch Changes

- bfdda93: Stops emitting a synthetic named export for most components, so TypeScript reports invalid named imports such as `import { Footer } from './Footer.astro'`. The generated default export now uses the public component name directly. It falls back to the internal suffixed name plus a named alias only when the component's frontmatter or template uses that name, for example `Date.astro` calling `new Date()`, or when the name is `Astro` or `Fragment`.

## 0.1.4

### Patch Changes

- 81881cb: Moves `@emnapi/runtime` from `devDependencies` to `dependencies` so package managers that do not auto-install peer dependencies (e.g. Yarn 1) can load `@astrojs/astro2tsx` without a manual install.

## 0.1.3

### Patch Changes

- 266acf4: Fixes an issue where processing instructions weren't correctly parsed, resulting in an error. Now the following code is correctly transformed:
  
  ```html
  <?xml version="1.0" encoding="UTF-8"?>
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" {...Astro.props}>
  	<circle cx="5" cy="5" r="4" />
  </svg>
  ```
- 089b077: Updates Astro’s `oxc` fork to the latest commit

## 0.1.2

### Patch Changes

- 22b0de0: Add a completion mapping for Volar when an Astro document has no frontmatter.
- d61b277: Fix incorrect parsing when transforming Astro files with regex literals starting with `>` in frontmatter.
- 60ba11a: Map generated frontmatter terminator text to its source boundary for editor tooling.

## 0.1.1

### Patch Changes

- 7819910: Emit `ExtractedStyleType` as a runtime `enum` instead of a `const enum` in the generated `.d.ts`
