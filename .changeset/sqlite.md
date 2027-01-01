---
"bugtrail-storage-sqlite": minor
"bugtrail-storage-d1": minor
---

New package `bugtrail-storage-sqlite`: keep errors in a SQLite file on your own server, or in a database on Turso.
`bugtrail-storage-d1` now takes its SQL from there. Nothing changes for an existing install; only the `migrations`
folder moved to the new package.
