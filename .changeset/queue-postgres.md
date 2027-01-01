---
"bugtrail-queue-postgres": minor
"bugtrail-core": minor
"bugtrail-storage-postgres": minor
---

New package `bugtrail-queue-postgres`: a queue in the same Postgres database, for servers. With Postgres, a migration adds
its table: run `bugtrail deploy` or `bugtrail migrate`. `bugtrail-core` has `consumeQueue`, which other queues can build on.
