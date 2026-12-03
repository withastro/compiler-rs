---
"@astrojs/compiler-binding": patch
"@astrojs/compiler-rs": patch
---

Fixes a crash (`SIGILL`, exit code 132) when loading the Linux x64 glibc native binding on CPUs without BMI2 or AVX2 support, such as Intel Sandy Bridge and Ivy Bridge. `NAPI_RS_FORCE_WASI=true` and `NAPI_RS_FORCE_WASI=error` now load the WASI binding without loading the native binding first, so they work as a fallback on CPUs where the native binding can't run.
