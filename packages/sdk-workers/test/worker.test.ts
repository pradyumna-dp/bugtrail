import type { ExecutionContext } from '@cloudflare/workers-types';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type BugtrailOptions, bugtrail, createClient, withBugtrail } from '../src/index.js';

const options: BugtrailOptions = { url: 'https://errors.example.com', key: 'k', release: '1.0.0' };
const server = vi.fn<typeof fetch>();
let waiting: Promise<unknown>[];
const context = () =>
  ({
    waitUntil: (promise: Promise<unknown>) => waiting.push(promise),
    passThroughOnException() {},
    props: {},
  }) as unknown as ExecutionContext;
const sent = async () => {
  await Promise.all(waiting);
  return server.mock.calls.flatMap(([, init]) => JSON.parse(String(init?.body)).events);
};
const request = (url = 'https://shop.example.com/cart?token=secret') =>
  new Request(url, { method: 'POST' }) as never;

beforeEach(() => {
  waiting = [];
  server.mockReset().mockImplementation(async () => new Response('{}', { status: 202 }));
  vi.stubGlobal('fetch', server);
});
afterEach(() => vi.unstubAllGlobals());

it('reports what a handler throws, and throws it again', async () => {
  const worker = withBugtrail(options, {
    async fetch() {
      throw new TypeError('boom');
    },
  });
  await expect(worker.fetch?.(request(), {}, context())).rejects.toThrow('boom');
  const [event] = await sent();
  expect(event).toMatchObject({
    platform: 'node',
    release: '1.0.0',
    error: { type: 'TypeError', message: 'boom' },
    context: {
      runtime: 'cloudflare-workers',
      handler: 'fetch',
      method: 'POST',
      url: 'https://shop.example.com/cart',
    },
  });
  expect(event.error.frames.length).toBeGreaterThan(0);
});

it('answers without waiting for a caught error to be sent', async () => {
  let finish = () => {};
  server.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(new Response('{}', { status: 202 }));
      }),
  );
  const worker = withBugtrail((env: { KEY: string }) => ({ ...options, key: env.KEY }), {
    async fetch(_request, _env, ctx) {
      bugtrail(ctx).captureException(new Error('caught'), { userId: 'u1' });
      return new Response('fine') as never;
    },
  });
  const response = await worker.fetch?.(request(), { KEY: 'from-env' }, context());
  expect(await response?.text()).toBe('fine');
  finish();
  expect(await sent()).toMatchObject([{ userId: 'u1', error: { message: 'caught' } }]);
  expect(server.mock.calls[0]?.[1]?.headers).toMatchObject({ 'x-bugtrail-key': 'from-env' });
});

it('describes scheduled and queue handlers', async () => {
  const fail = async () => {
    throw new Error('x');
  };
  const worker = withBugtrail(options, { scheduled: fail, queue: fail });
  await expect(worker.scheduled?.({ cron: '0 * * * *' } as never, {}, context())).rejects.toThrow();
  await expect(worker.queue?.({ queue: 'mail' } as never, {}, context())).rejects.toThrow();
  expect((await sent()).map((event) => event.context)).toMatchObject([
    { handler: 'scheduled', cron: '0 * * * *' },
    { handler: 'queue', queue: 'mail' },
  ]);
});

it('sends through a service binding', async () => {
  const service = { fetch: vi.fn(async () => new Response('{}', { status: 202 })) };
  createClient({ ...options, service }, context()).captureException(new Error('x'));
  await Promise.all(waiting);
  expect(service.fetch).toHaveBeenCalledOnce();
  expect(server).not.toHaveBeenCalled();
});

it.each([
  ['fails twice', 503, 2],
  ['is over its limit', 429, 1],
])('gives up quickly when Bugtrail %s', async (_, status, tries) => {
  server.mockImplementation(async () => new Response('{}', { status }));
  const client = createClient(options, context());
  client.captureException(new Error('one'));
  client.captureException(new Error('two'));
  await Promise.all(waiting);
  expect(server).toHaveBeenCalledTimes(tries);
});

it('says so when there is no client', () => {
  expect(() => bugtrail({})).toThrow('withBugtrail');
});
