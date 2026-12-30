<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-sdk-workers</h1>

<p><strong>Error reporting for Cloudflare Workers that never slows the response.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-sdk-workers"><img src="https://img.shields.io/npm/v/bugtrail-sdk-workers?color=2c5bf2" alt="Version on npm"></a>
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

- **Wraps every handler:** `fetch`, `scheduled`, `queue` and more.
- **Sends after the response,** with `waitUntil`.
- **Same account?** Works through a service binding.

## Set up

```sh
npm install bugtrail-sdk-workers
```

```ts
import { bugtrail, withBugtrail } from 'bugtrail-sdk-workers';

export default withBugtrail<Env>(
  (env) => ({
    url: 'https://errors.example.com',
    key: env.BUGTRAIL_KEY, // an ingest key that has no web addresses set
    release: '2.4.1',
    environment: 'production',
  }),
  {
    async fetch(request, env, ctx) {
      try {
        return await checkout(request);
      } catch (error) {
        bugtrail(ctx).captureException(error, { tags: { feature: 'checkout' } });
        return new Response('Please try again', { status: 500 });
      }
    },
  },
);
```

Whatever `fetch`, `scheduled`, `queue` or another handler throws is reported and then thrown again. Sending happens
after the response, so it does not slow your Worker down.

A framework such as Hono catches errors itself. Report them from its error handler, with
`bugtrail(c.executionCtx).captureException(error)`.

## When Bugtrail is on the same account

Cloudflare blocks ordinary requests between two Workers on the same workers.dev subdomain or zone. Connect them with
a service binding instead:

```toml
[[services]]
binding = "BUGTRAIL"
service = "my-errors" # the name of the Worker that runs Bugtrail
```

```ts
(env) => ({ url: 'https://errors.example.com', key: env.BUGTRAIL_KEY, service: env.BUGTRAIL });
```

## Readable stack traces

Optional: upload your Worker's source map to see your own files and lines. See
[the guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/source-maps.md).

## Durable Objects and Workflows

They have no handlers to wrap. Make a client yourself: `createClient(options, this.ctx).captureException(error)`.

Events show up under the platform Node, with `cloudflare-workers` as the runtime.

## What you see

![One issue in Bugtrail: counts, a chart, releases, environments and the stack trace](https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/issue-light.png)
