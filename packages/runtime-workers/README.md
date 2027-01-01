<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-runtime-workers</h1>

<p><strong>Run Bugtrail on Cloudflare Workers.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-runtime-workers"><img src="https://img.shields.io/npm/v/bugtrail-runtime-workers?color=2c5bf2" alt="Version on npm"></a>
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

```ts
import { createWorker, workersRateLimiter } from 'bugtrail-runtime-workers';
import { d1Storage } from 'bugtrail-storage-d1';

export default createWorker((env: Env) => ({
  storage: d1Storage(env.DB),
  rateLimiter: workersRateLimiter(env.INGEST_LIMITER, { eventsPerMinute: 100 }),
}));
```

`wrangler.toml` needs the binding of the database, the rate limit, and a cron trigger. **Without the cron trigger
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
