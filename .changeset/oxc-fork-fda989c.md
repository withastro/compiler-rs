---
"@astrojs/astro2tsx": patch
"@astrojs/compiler-binding": patch
"@astrojs/compiler-rs": patch
---

Updates Astro’s `oxc` fork, which fixes `parse()` returning invalid JSON for escaped tag and attribute names, and implicit fragments in expressions spanning the surrounding whitespace and closing `}`
