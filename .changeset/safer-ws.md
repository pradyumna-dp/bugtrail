---
"create-bugtrail": patch
---

A new install has no `npm audit` warnings: it uses a version of `ws`, a part of wrangler, without the known problems.
For an existing one, add `"overrides": { "miniflare": { "ws": "^8.23.4" } }` to its `package.json` and run `npm install`.
