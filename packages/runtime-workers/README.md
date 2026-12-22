# bugtrail-runtime-workers

```ts
import { createWorker, workersRateLimiter } from 'bugtrail-runtime-workers';
import { d1Storage } from 'bugtrail-storage-d1';

export default createWorker((env: Env) => ({
  storage: d1Storage(env.DB),
  rateLimiter: workersRateLimiter(env.INGEST_LIMITER, { eventsPerMinute: 100 }),
}));
```

`wrangler.toml` needs the D1 binding, the rate limit, and a cron trigger. **Without the cron trigger
nothing is ever deleted.**

```toml
[[ratelimits]]
name = "INGEST_LIMITER"
namespace_id = "1001"
simple = { limit = 100, period = 60 }

[triggers]
crons = ["17 * * * *"]
```

Keep `eventsPerMinute` the same as `limit`. The rate limit is approximate: each server process stops
at the limit exactly, but Cloudflare adds the processes together with some delay, and separately in
each of its locations. The daily quota is the exact limit.

Requests with made-up keys are refused, but each one still costs a database read. If someone floods
your service that way, add a Cloudflare WAF rate limiting rule for `/api/v1/events`.
