<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-storage-mysql</h1>

<p><strong>Keep your errors in your own MySQL database.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-storage-mysql"><img src="https://img.shields.io/npm/v/bugtrail-storage-mysql?color=2c5bf2" alt="Version on npm"></a>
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
npm install bugtrail-storage-mysql mysql2
```

For MySQL 8.0.19 or newer: your own server, or a service such as Amazon RDS or Google Cloud SQL. MariaDB is not supported: its
SQL is different in places. Nor is a service without stored procedures.

**On a server**, with a pool of connections:

```ts
import { migrate, mysqlDatabase, mysqlStorage } from 'bugtrail-storage-mysql';
import { createPool } from 'mysql2/promise';

const db = mysqlDatabase(createPool({ uri: process.env.DATABASE_URL, connectionLimit: 10 }));
await migrate(db); // before each new version starts; several servers can do it at once
const storage = mysqlStorage(db);
```

MySQL 8 takes a password only over an encrypted connection. If yours fails with `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`, pass
[`ssl`](https://sidorares.github.io/node-mysql2/docs/examples/connections/create-connection) to `createPool`.

**In a Worker**, through [Hyperdrive](https://developers.cloudflare.com/hyperdrive/), with a new connection each time,
because a Worker cannot keep one between requests. It needs the compatibility flag `nodejs_compat`:

```ts
const { host, port, user, password, database } = env.HYPERDRIVE;
const db = mysqlDatabase(() =>
  createConnection({
    ...{ host, port, user, password, database },
    disableEval: true, // Workers may not make code from text
    allowPublicKeyRetrieval: true, // safe here: the connection to Hyperdrive stays inside Cloudflare
  }),
);
const storage = mysqlStorage(db);
```

Turn off caching for that Hyperdrive configuration, or the dashboard can show what was true a minute ago. Run `migrate` from
your computer or a deploy script, straight on the database and not through Hyperdrive.

## What it does in your database

- Every table starts with `bugtrail_`. In a database shared with an app, the app's tables are never touched.
- The user needs all rights on that database, `CREATE ROUTINE` included, and no others. Storing an error is one call of a
  procedure, and takes one round trip.
- MySQL cannot undo a change to a table. If an upgrade fails halfway, fix the cause and run `migrate` again: it goes on where
  it stopped.
- The size that Bugtrail shows, and that `limits.maxDatabaseBytes` is about, is the space in use. After a delete, MySQL
  keeps the files as big as they were and fills them again, so the disk can hold somewhat more than that. Set the limit
  to what you want to spend on errors; the default is 500 MB.

The SQL lives in `migrations/`. Never edit a released file; add the next number instead. `pnpm build` turns the files
into `src/migrations.generated.ts`.
