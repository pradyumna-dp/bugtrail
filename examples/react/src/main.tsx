import { BugtrailProvider, init, rootErrorHandlers } from 'bugtrail-sdk-react';
import { createRoot } from 'react-dom/client';
import { App } from './app';

const { VITE_BUGTRAIL_URL: url, VITE_BUGTRAIL_KEY: key } = import.meta.env;
if (!url || !key) throw new Error('Run "pnpm seed" in examples/workers first');

const bugtrail = init({ url, key, release: '1.0.0', environment: 'development' });

const root = document.getElementById('root');
if (root) {
  createRoot(root, rootErrorHandlers(bugtrail)).render(
    <BugtrailProvider client={bugtrail}>
      <App />
    </BugtrailProvider>,
  );
}
