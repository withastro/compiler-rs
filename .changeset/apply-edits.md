---
"@astrojs/compiler-rs": minor
---

Adds `applyEdits` in `@astrojs/compiler-rs/edits`, which replaces ranges of `.astro` source at AST offsets without reformatting the rest of the file and returns the edited code with its AST.
