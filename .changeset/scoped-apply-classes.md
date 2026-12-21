---
'@astrojs/compiler-binding': patch
'@astrojs/compiler-rs': patch
---

Fixes scoped styles rewriting Tailwind `@apply` classes with arbitrary values such as `w-[calc(100%+48px)]` and `[transform:scale(var(--s,1))]`.
