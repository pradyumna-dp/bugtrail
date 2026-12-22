# bugtrail-queue-cloudflare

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
