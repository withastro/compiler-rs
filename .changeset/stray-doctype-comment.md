---
"@astrojs/astro2tsx": patch
---

Fixes `astro check` reporting "Expected an element name but instead found '!'" when content such as a `{/* comment */}` comes before `<!doctype html>`. Scripts, styles, and comments after such a doctype are now processed like the rest of the template.
