# bugtrail-sdk-react

Reports errors from React apps to your own [Bugtrail](https://github.com/pradyumna-dp/bugtrail). For React 18
and 19.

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
