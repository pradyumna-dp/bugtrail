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
pauses for a minute. Without a connection, events wait until the browser is online again, as long as the page
stays open. At most 30 events wait in memory; more are dropped.

`flush()` waits up to five seconds for pending events; pass another limit in milliseconds.

Private data is removed on the server, after the event has left the browser. `beforeSend` sees every event first and
can change it, or drop it by returning null.

**Install ID:** each browser gets a random ID, kept in `localStorage` and sent with its errors. When someone asks
you to delete their data and you sent no user ID, `bugtrail.getInstallId()` gives the ID to delete by, under
Settings > Delete data. It is not built from anything about the device. Pass `installId: false` to store none; your
privacy notice may need to mention it otherwise.

**Readable stack traces, optional:** a minified app reports minified names. Upload source maps to see your own
files and lines, and add the plugin from `bugtrail-sdk-web/vite` for exact lines during development. See
[the guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/source-maps.md).

Using React? Take [bugtrail-sdk-react](https://www.npmjs.com/package/bugtrail-sdk-react) instead.
