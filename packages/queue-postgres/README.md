<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-queue-postgres</h1>

<p><strong>Queue errors in the Postgres database you already have.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-queue-postgres"><img src="https://img.shields.io/npm/v/bugtrail-queue-postgres?color=2c5bf2" alt="Version on npm"></a>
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
npm install bugtrail-queue-postgres bugtrail-storage-postgres pg
```

An error goes into the queue first, and is stored a moment later. Answers stay fast, and a failed try is repeated for about a
day. The queue is a table next to the other tables of Bugtrail, so there is nothing else to run.

[The Bugtrail server](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md) uses it by itself. In an app of your
own:

```ts
import { createBugtrail } from 'bugtrail-core';
import { postgresQueue } from 'bugtrail-queue-postgres';
import { postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';

const db = postgresDatabase(pool);
const queue = postgresQueue(db);
const bugtrail = createBugtrail({ storage: postgresStorage(db), queue });

const consumer = queue.consume((job) => bugtrail.processJob(job));
// Before the process ends:
await consumer.stop();
```

- Run `consume` in as many processes as you like, or in others than those that answer requests. Each error goes to one of them.
- `consume(handle, { concurrency: 20 })` stores more at the same time. The default is 10.
- After 30 tries an error is set aside for 14 days. `queue.retryGivenUp()` tries all of those again.
