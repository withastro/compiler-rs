---
"@astrojs/compiler-rs": minor
---

Adds `applyEdits` to `@astrojs/compiler-rs/utils`, with the `insertBefore`, `insertAfter`, `replace` and `remove` helpers. It applies a list of edits addressed by the `start`/`end` of AST nodes from `parse()` and leaves the rest of the source untouched, so a tool can rename a component, add an import or change an attribute without reformatting the file. The result is parsed again, and `applyEdits` throws if it has parse errors or if code outside the edits is parsed differently.
