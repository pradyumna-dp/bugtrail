---
"bugtrail-core": minor
"bugtrail-storage-d1": minor
"bugtrail-ui": minor
"bugtrail-testkit": minor
---

A project can have its own daily event limit, days to keep events and sampling rate, and can be
deleted with all its data. Both are on its Settings page. Run `bugtrail deploy` to apply the new
migration. Storage adapters have new methods: `getProjectLimits`, `setProjectLimits`,
`listProjectLimits`, `addSampled` and `deleteProject`.
