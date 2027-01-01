---
"create-bugtrail": minor
"bugtrail-cli": minor
---

`create-bugtrail` asks where to store errors: Cloudflare D1, Postgres, MySQL or Turso. `bugtrail deploy` connects the Worker
to that database, and every command works with it. `bugtrail init --database postgres` does the same for a Worker you
already have. Nothing changes for an existing install.
