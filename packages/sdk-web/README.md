# bugtrail-sdk-web

Reports errors from web apps to your own [Bugtrail](https://github.com/pradyumna-dp/bugtrail).

```sh
npm install bugtrail-sdk-web
```

Create an ingest key in Bugtrail, then add this to your app's first file:

```ts
import { init } from 'bugtrail-sdk-web';

const bugtrail = init({
  url: 'https://errors.example.com',
  key: 'bt_ingest_…', // a public ingest key, never a read key
  release: '2.4.1',
  environment: 'production',
});

bugtrail.captureException(error, { tags: { feature: 'checkout' } });
```

Uncaught errors and unhandled promise rejections are reported on their own.

When the server answers `429`, the SDK waits as long as `Retry-After` asks, up to an hour.

A failed send is retried three times with growing waits. Then that event is dropped and sending
pauses for a minute. At most 30 events wait in memory; more are dropped.

`flush()` waits up to five seconds for pending events; pass another limit in milliseconds.

Scrubbing currently happens on the server only, so events leave the browser unscrubbed.
