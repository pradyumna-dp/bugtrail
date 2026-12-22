# bugtrail-sdk-web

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

A failed send is retried three times with growing waits. Then that event is dropped and sending
pauses for a minute. At most 30 events wait in memory; more are dropped.

Scrubbing currently happens on the server only, so events leave the browser unscrubbed.
