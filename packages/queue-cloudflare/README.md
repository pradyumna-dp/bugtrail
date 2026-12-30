<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-queue-cloudflare</h1>

<p><strong>Keep every event, even when the database is briefly down.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-queue-cloudflare"><img src="https://img.shields.io/npm/v/bugtrail-queue-cloudflare?color=2c5bf2" alt="Version on npm"></a>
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

Queues events with Cloudflare Queues, so a short database failure does not lose them.

```ts
import { cloudflareQueue } from 'bugtrail-queue-cloudflare';

export default createWorker((env: Env) => ({
  storage: d1Storage(env.DB),
  queue: cloudflareQueue(env.EVENTS),
}));
```

`createWorker` from `bugtrail-runtime-workers` also consumes the queue. `wrangler.toml` needs both sides:

```toml
[[queues.producers]]
binding = "EVENTS"
queue = "bugtrail-events"

[[queues.consumers]]
queue = "bugtrail-events"
max_batch_size = 50
max_batch_timeout = 2
max_retries = 30
dead_letter_queue = "bugtrail-events-dead"
```

**Keep `max_retries` at 30.** Bugtrail waits 30 seconds after the first failure and doubles that up to an
hour, so 30 retries take about a day. Cloudflare's default of 3 gives up after a few minutes.

**Cost**: an event takes three queue operations. Cloudflare's free plan includes 10,000 a day, enough for
about 3,300 events, so process inline there.

## Dead letters

Events that still fail move to `bugtrail-events-dead`. Cloudflare deletes them after its retention
period: 24 hours on the free plan, and 4 days by default on the paid plan.

To replay them, fix the cause, add this to `wrangler.toml` and deploy. Remove it again once the queue is
empty. Events that were already stored are not counted twice.

```toml
[[queues.consumers]]
queue = "bugtrail-events-dead"
max_retries = 30
```
