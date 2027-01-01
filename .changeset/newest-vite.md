---
"bugtrail-cli": patch
---

Source maps from the newest Vite give the right lines and function names where the build moved a function into its
caller. Before, such a line could point at the end of the function instead.
