<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-sdk-web</h1>

<p><strong>See what breaks in your users’ browsers.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-sdk-web"><img src="https://img.shields.io/npm/v/bugtrail-sdk-web?color=2c5bf2" alt="Version on npm"></a>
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

- **One call to start.** Uncaught errors and rejected promises are reported on their own.
- **Survives a bad network.** It retries, waits while offline, and backs off when asked.
- **Readable traces.** Upload source maps, with a Vite plugin for development.

## Set up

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
stays open. At most 30 events wait in memory; more are dropped. The next event that arrives says how many were dropped
before it, and the health page shows that.

`flush()` waits up to five seconds for pending events; pass another limit in milliseconds.

Private data is removed on the server, after the event has left the browser. `beforeSend` sees every event first and
can change it, or drop it by returning null.

**Failed requests, optional:** pass `failedRequests: true` to also report requests of your app that the server failed,
with a status of 500 or more, or that got no answer. It covers `fetch` and `XMLHttpRequest`, and leaves out query
strings, bodies, cancelled requests and moments without a connection. An API that is down can cause many errors, which
count towards the daily limit. To choose by address, pass a function:

```ts
failedRequests: (url) => url.startsWith('https://api.example.com/'),
```

**Install ID:** each browser gets a random ID, kept in `localStorage` and sent with its errors. When someone asks
you to delete their data and you sent no user ID, `bugtrail.getInstallId()` gives the ID to delete by, under
Settings > Delete data. It is not built from anything about the device. Pass `installId: false` to store none; your
privacy notice may need to mention it otherwise.

**Readable stack traces, optional:** a minified app reports minified names. Upload source maps to see your own
files and lines, and add the plugin from `bugtrail-sdk-web/vite` for exact lines during development. See
[the guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/source-maps.md).

Using React? Take [bugtrail-sdk-react](https://www.npmjs.com/package/bugtrail-sdk-react) instead.

## What you see

![One issue in Bugtrail: counts, a chart, releases, environments and the stack trace](https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/issue-light.png)
