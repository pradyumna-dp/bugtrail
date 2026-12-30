<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-sdk-react</h1>

<p><strong>Error boundaries that tell you what broke. For React 18 and 19.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-sdk-react"><img src="https://img.shields.io/npm/v/bugtrail-sdk-react?color=2c5bf2" alt="Version on npm"></a>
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

- **`ErrorBoundary`** shows a fallback and reports the error with its components.
- **Uncaught errors** and rejected promises are reported on their own.
- **Readable traces** with source maps and a Vite plugin.

## Set up

```sh
npm install bugtrail-sdk-react
```

```tsx
import { BugtrailProvider, ErrorBoundary, init, rootErrorHandlers } from 'bugtrail-sdk-react';

const bugtrail = init({
  url: 'https://errors.example.com',
  key: 'bt_ingest_…', // an ingest key, never a read key
  release: '2.4.1',
  environment: 'production',
});

createRoot(document.getElementById('root')!, rootErrorHandlers(bugtrail)).render(
  <BugtrailProvider client={bugtrail}>
    <ErrorBoundary fallback={({ reset }) => <button onClick={reset}>Try again</button>}>
      <App />
    </ErrorBoundary>
  </BugtrailProvider>,
);
```

- `ErrorBoundary` reports an error from rendering, with the components it came from, and shows the fallback.
  Put one around each part of a page that can fail on its own.
- `rootErrorHandlers` is for React 19. It adds the components to errors that no boundary caught.
- `useBugtrail()` gives you the client, for errors React does not see, such as in an event handler:

```tsx
const bugtrail = useBugtrail();
bugtrail.captureException(error, { tags: { feature: 'checkout' } });
```

Uncaught errors and unhandled promise rejections are reported on their own. An error is reported once, even if
several of these see it. The rest works as in [bugtrail-sdk-web](https://www.npmjs.com/package/bugtrail-sdk-web),
which this package includes. Call `init` in the browser only, not while rendering on a server.

**Readable stack traces, optional:** upload source maps to see your own files and lines instead of minified ones, and
add the plugin from `bugtrail-sdk-react/vite` for exact lines during development. See
[the guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/source-maps.md).

## What you see

![One issue in Bugtrail: counts, a chart, releases, environments and the stack trace](https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/issue-light.png)
