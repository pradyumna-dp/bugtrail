<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-sdk-node</h1>

<p><strong>Know when your Node.js server or script fails.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-sdk-node"><img src="https://img.shields.io/npm/v/bugtrail-sdk-node?color=2c5bf2" alt="Version on npm"></a>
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

- **Catches the uncaught.** Exceptions and unhandled rejections, without changing how your process ends.
- **Express ready.** One line of middleware.
- **Keeps paths private.** Files are named from your app's folder, not your disk.
- **Works with what you have.** Node 20.19 and newer, with `import` or `require`.

## Set up

```sh
npm install bugtrail-sdk-node
```

```ts
import { init } from 'bugtrail-sdk-node';

export const bugtrail = init({
  url: 'https://errors.example.com',
  key: process.env.BUGTRAIL_KEY!, // an ingest key that has no web addresses set
  release: '2.4.1',
  environment: 'production',
});
```

Call `init` first, so that errors while the rest of the app loads are reported too.

**Uncaught errors** and unhandled rejections are reported, printed, and then end the process with code 1, which is
what Node does without this package too. If your app has its own `uncaughtException` listener, it decides instead.
Pass `uncaught: false` to turn this off.

**Express:** add this after your routes. Errors with a status below 500 are left out.

```ts
app.use(expressErrorHandler(bugtrail));
```

**Anywhere else**, such as Fastify's `onError` hook:

```ts
bugtrail.captureException(error, { request, userId: user.id, tags: { feature: 'orders' } });
```

**File names** are sent from the folder the app was started in, such as `src/orders.ts`, so that full paths stay on
your machine and one error makes one issue wherever it runs. A dependency outside that folder is named from
`node_modules`. Other files outside it keep their full path.

`request` adds the method and the path. The query is left out, because it often holds private data.

In a script or a serverless function, `await bugtrail.flush()` before the end. `beforeSend` can change an event or
drop it.

Compiled TypeScript shows the lines of the JavaScript. Start Node with `--enable-source-maps` to get your own.

## What you see

![One issue in Bugtrail: counts, a chart, releases, environments and the stack trace](https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/issue-light.png)
