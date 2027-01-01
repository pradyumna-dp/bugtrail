<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-storage-sqlite</h1>

<p><strong>Keep your errors in a SQLite file, or in a database on Turso.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-storage-sqlite"><img src="https://img.shields.io/npm/v/bugtrail-storage-sqlite?color=2c5bf2" alt="Version on npm"></a>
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

**In a file**, for a server with a disk of its own:

```ts
import { migrate, sqliteStorage } from 'bugtrail-storage-sqlite';
import { openSqliteFile } from 'bugtrail-storage-sqlite/file';

const db = openSqliteFile('bugtrail.db');
await migrate(db); // before each new version starts
const storage = sqliteStorage(db);
```

It uses the SQLite inside Node, so there is nothing else to install. You need Node 22.19 or newer; Node 22 prints a
warning that its SQLite is experimental. Several processes on one machine can share the file. Do not put it on a network
drive, and do not use it in a cloud function, which loses its disk.

To back it up while it is in use, run `sqlite3 bugtrail.db ".backup copy.db"`. Copying only the `.db` file can miss the
newest errors, which are in the `-wal` file next to it.

**On [Turso](https://turso.tech)**, or your own libSQL server, from anywhere, such as a Worker:

```ts
import { migrate, sqliteStorage } from 'bugtrail-storage-sqlite';
import { tursoDatabase } from 'bugtrail-storage-sqlite/turso';

const db = tursoDatabase({
  url: 'libsql://errors-you.turso.io',
  authToken: env.TURSO_TOKEN, // secret: `turso db tokens create errors`
});
await migrate(db); // from a deploy script, before each release
const storage = sqliteStorage(db);
```

It needs only `fetch`. Without `https`, it connects to your own machine only, so that the token is never sent in the open.

Set `limits.maxDatabaseBytes` in Bugtrail's settings to what your disk or plan holds; the default is 500 MB.

Every table starts with `bugtrail_`. In a database shared with an app, Bugtrail's migrations add and
change only those tables, but they do run in that database on each upgrade.

The SQL lives in `migrations/`, and [bugtrail-storage-d1](https://www.npmjs.com/package/bugtrail-storage-d1) uses the same.
Never edit a released file; add the next number instead. `pnpm build` turns the files into
`src/migrations.generated.ts`.
