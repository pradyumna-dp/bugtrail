<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-queue-redis</h1>

<p><strong>Queue errors with Redis or Valkey.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-queue-redis"><img src="https://img.shields.io/npm/v/bugtrail-queue-redis?color=2c5bf2" alt="Version on npm"></a>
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
npm install bugtrail-queue-redis
```

Errors wait in Redis or Valkey until they are stored. Choose it for many errors a second; for most, the
[queue in Postgres](https://www.npmjs.com/package/bugtrail-queue-postgres) is enough and needs nothing extra. It has no
dependencies.

```ts
import { createBugtrail } from 'bugtrail-core';
import { redisQueue } from 'bugtrail-queue-redis';

const queue = redisQueue(process.env.REDIS_URL); // redis://user:password@host:6379
const bugtrail = createBugtrail({ storage, queue });

const consumer = queue.consume((job) => bugtrail.processJob(job));
// Before the process ends:
await consumer.stop();
queue.close();
```

- Redis 6 or newer, or any Valkey. `rediss://` turns encryption on.
- Turn on `appendonly`, and set `maxmemory-policy noeviction`. Otherwise Redis may lose what waits.
- Run `consume` in as many processes as you like. Each error goes to one of them.
- After 30 tries, about a day, an error is set aside for 14 days. `queue.retryGivenUp()` tries all of those again.
- [The Bugtrail server](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md) uses it with `BUGTRAIL_QUEUE=redis://…`.
