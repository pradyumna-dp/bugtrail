# bugtrail-sdk-workers

Reports errors from Cloudflare Workers to your own [Bugtrail](https://github.com/pradyumna-dp/bugtrail).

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
