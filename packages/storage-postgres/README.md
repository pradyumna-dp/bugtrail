<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-storage-postgres</h1>

<p><strong>Keep your errors in your own Postgres database.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-storage-postgres"><img src="https://img.shields.io/npm/v/bugtrail-storage-postgres?color=2c5bf2" alt="Version on npm"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml"><img src="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-green" alt="Licence: Apache 2.0"></a>
</p>

<p>
<a href="https://github.com/pradyumna-dp/bugtrail#readme">What is Bugtrail?</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#get-started">Get started</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#packages">All packages</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail/issues">Report a problem</a>
</p>

</div>

> Part of [Bugtrail](https://github.com/pradyumna-dp/bugtrail), open-source error tracking that runs in your own cloud. Your errors stay with you.

```sh
npm install bugtrail-storage-postgres pg
```

For Postgres 14 or newer: your own server, or a service such as Neon, Supabase, Amazon RDS or Google Cloud SQL.

**On a server**, with a pool of connections:

```ts
import { migrate, postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';
import { Pool } from 'pg';

const db = postgresDatabase(new Pool({ connectionString: process.env.DATABASE_URL, max: 10 }));
await migrate(db); // before each new version starts; several servers can do it at once
const storage = postgresStorage(db);
```

**In a Worker**, through [Hyperdrive](https://developers.cloudflare.com/hyperdrive/), with a new connection each time,
because a Worker cannot keep one between requests. It needs the compatibility flag `nodejs_compat`:

```ts
const { connectionString } = env.HYPERDRIVE;
const db = postgresDatabase(
  () => new Client({ connectionString, connectionTimeoutMillis: 10_000 }),
);
const storage = postgresStorage(db);
```

Turn off caching for that Hyperdrive configuration, or the dashboard can show what was true a minute ago. Run `migrate` from
your computer or a deploy script, straight on the database and not through Hyperdrive.

## What it does in your database

- Everything is in a schema of its own, `bugtrail`. In a database shared with an app, the app's tables are never touched.
- `migrate` creates that schema, so its user needs the right to do so. Without it, have an administrator run
  `CREATE SCHEMA bugtrail AUTHORIZATION your_user` once.
- Storing an error is one call of a function in that schema, and takes one round trip.
- The size that Bugtrail shows, and that `limits.maxDatabaseBytes` is about, is the space in use. After a delete, Postgres
  keeps the files as big as they were and fills them again, so the disk can hold somewhat more than that. Set the limit
  to what you want to spend on errors; the default is 500 MB.
- Postgres cannot store the character NUL, so it is left out of errors that contain it.

The SQL lives in `migrations/`. Never edit a released file; add the next number instead. `pnpm build` turns the files
into `src/migrations.generated.ts`.
