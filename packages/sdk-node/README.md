# bugtrail-sdk-node

Reports errors from Node.js servers and scripts to your own [Bugtrail](https://github.com/pradyumna-dp/bugtrail).
For Node 20.19 and newer, with `import` or `require`.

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
