import { act, type ReactNode, useState } from 'react';
import { createRoot, type Root, type RootOptions } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  type BugtrailClient,
  BugtrailProvider,
  componentPath,
  ErrorBoundary,
  init,
  rootErrorHandlers,
  useBugtrail,
} from '../src/index.js';

const server = vi.fn<typeof fetch>();
let client: BugtrailClient;
let container: HTMLElement;
let root: Root | undefined;

const show = (node: ReactNode, options?: RootOptions) =>
  act(async () => {
    root = createRoot(container, options);
    root.render(node);
  });
const sent = async () => {
  await client.flush();
  return server.mock.calls.flatMap(([, init]) => JSON.parse(String(init?.body)).events);
};

let broken: boolean;
function Price() {
  if (broken) throw new TypeError('no price');
  return <i>7 euros</i>;
}
const Cart = () => (
  <div>
    <Price />
  </div>
);

function Pay() {
  const bugtrail = useBugtrail();
  const [done, setDone] = useState(false);
  const pay = () => {
    bugtrail.captureException(new Error('card declined'));
    setDone(true);
  };
  return (
    <button type="button" onClick={pay}>
      {done ? 'sorry' : 'pay'}
    </button>
  );
}

beforeEach(() => {
  broken = true;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  server.mockReset().mockImplementation(async () => new Response('{}', { status: 202 }));
  vi.stubGlobal('fetch', server);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  client = init({ url: 'https://errors.example.com', key: 'k' });
  container = document.body.appendChild(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  client.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('reports a failed component once, shows the fallback, and can try again', async () => {
  const onError = vi.fn();
  await show(
    <BugtrailProvider client={client}>
      <ErrorBoundary
        onError={onError}
        fallback={({ error, reset }) => (
          <button type="button" onClick={reset}>
            {(error as Error).message}
          </button>
        )}
      >
        <Cart />
      </ErrorBoundary>
    </BugtrailProvider>,
    rootErrorHandlers(client),
  );
  expect(container.textContent).toBe('no price');
  expect(onError).toHaveBeenCalledOnce();
  const events = await sent();
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ platform: 'web', error: { type: 'TypeError' } });
  expect(events[0].context.components).toMatch(
    /^Price \(\/\S+react\.test\.tsx:\d+:\d+\) < div < Cart < ErrorBoundary \(/,
  );

  broken = false;
  await act(async () => container.querySelector('button')?.click());
  expect(container.textContent).toBe('7 euros');
});

it('reports an error that no boundary caught', async () => {
  // React's test mode keeps such errors to itself, so this renders the ordinary way.
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  root = createRoot(container, rootErrorHandlers(client));
  root.render(<Cart />);
  await vi.waitFor(() => expect(server).toHaveBeenCalled());
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  expect(await sent()).toMatchObject([{ error: { message: 'no price' } }]);
});

it('gives components the client', async () => {
  await show(
    <BugtrailProvider client={client}>
      <Pay />
    </BugtrailProvider>,
  );
  await act(async () => container.querySelector('button')?.click());
  expect(container.textContent).toBe('sorry');
  expect(await sent()).toMatchObject([{ error: { message: 'card declined' } }]);
});

it('shows nothing by default, also without a client', async () => {
  await show(
    <ErrorBoundary>
      <Cart />
    </ErrorBoundary>,
  );
  expect(container.innerHTML).toBe('');
  expect(await sent()).toEqual([]);
});

it.each([
  [
    '\n    at Price (https://a.co/x.js:1:2)\n    at div\n    at Cart',
    'Price (/x.js:1:2) < div < Cart',
  ],
  [
    '\n    at sa (https://a.co/x-1a.js?v=2:1:2)\n    at https://a.co/x-1a.js:3:4',
    'sa (/x-1a.js:1:2) < ? (/x-1a.js:3:4)',
  ],
  ['\n    in Price (created by Cart)\n    in Cart', 'Price < Cart'],
  ['Price@https://a.co/x.js:1:2\ndiv@unknown:0:0', 'Price (/x.js:1:2) < div'],
  [undefined, ''],
])('reads a component stack: %j', (stack, path) => {
  expect(componentPath(stack)).toBe(path);
});
