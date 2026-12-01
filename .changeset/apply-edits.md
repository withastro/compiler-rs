---
"@astrojs/compiler-rs": minor
---

Adds `@astrojs/compiler-rs/edits` with `applyEdits` and the `insertBefore`, `insertAfter`, `replaceNode` and `removeNode` helpers. `applyEdits` applies a list of edits addressed by the `start`/`end` of AST nodes from `parse()`, leaves the rest of the source untouched and returns the edited code with its AST, so a tool can rename a component, add an import or change an attribute without reformatting the file. It refuses sources and results with parse errors; it does not check that code outside the edits keeps its structure.
