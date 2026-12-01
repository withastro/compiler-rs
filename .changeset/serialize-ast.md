---
"@astrojs/compiler-rs": minor
"@astrojs/compiler-binding": minor
---

Implements `serialize()` in `@astrojs/compiler-rs/utils`, which prints an AST returned by `parse()` back to `.astro` source instead of throwing. Markup is printed from the AST, so elements, attributes, text and comments can be edited; JavaScript is copied from the parsed source, so JavaScript nodes can be kept, moved or removed but not edited. The output is parsed again and `serialize()` throws if it does not match the AST. A new `source` option supplies the source text for an AST that did not come straight from `parse()`.
