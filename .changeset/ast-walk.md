---
'@astrojs/compiler-rs': minor
---

Adds `walk`, `walkAsync` and `is` to `@astrojs/compiler-rs/utils`, and exports types for the AST returned by `parse()` from a new `@astrojs/compiler-rs/types` entry. The main entry exports `RootNode`.

`ParseResult.ast` is now typed as `RootNode` instead of `Record<string, any>`, which can surface type errors in code that reads the tree without narrowing.
