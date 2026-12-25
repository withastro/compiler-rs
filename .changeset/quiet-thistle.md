---
"@astrojs/compiler-binding": patch
"@astrojs/compiler-rs": patch
---

Preserves non-breaking spaces (such as U+00A0 and U+202F) in `compact: true` output and in component default slots, instead of treating them as collapsible whitespace.
