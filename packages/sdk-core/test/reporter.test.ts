import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createReporter, type ReporterOptions } from '../src/index.js';

const server = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
const start = (options: Partial<ReporterOptions> = {}) =>
  createReporter(
    { url: 'https://errors.example.com/', key: 'k', ...options },
    { platform: 'node', patient: true, context: () => ({ a: 1 }), fetch: server },
  );
const sent = () => server.mock.calls.flatMap(([, init]) => JSON.parse(String(init.body)).events);

beforeEach(() => server.mockClear());
afterEach(() => vi.useRealTimers());

it('lets the app change or drop an event', async () => {
  const reporter = start({
    beforeSend: (event) =>
      event.error.message === 'noise' ? null : { ...event, tags: { checked: 'yes' } },
  });
  reporter.capture(new Error('noise'));
  reporter.capture(new Error('real'));
  await reporter.flush();
  expect(sent()).toMatchObject([{ error: { message: 'real' }, tags: { checked: 'yes' } }]);
});

it('survives a beforeSend that throws', () => {
  const reporter = start({
    beforeSend: () => {
      throw new Error('mine');
    },
  });
  expect(() => reporter.capture(new Error('x'))).not.toThrow();
});

it('names the cause of an error, also when it is no error', async () => {
  const reporter = start();
  const inner = new TypeError('inner');
  inner.stack =
    'TypeError: inner\n    at reserve (/app/stock.ts:33:15)\n    at place (/app/a.ts:1:1)';
  reporter.capture(new Error('outer', { cause: inner }));
  reporter.capture(new Error('outer', { cause: 'plain' }));
  reporter.capture(new Error('outer'), { context: { b: 2 } });
  await reporter.flush();
  expect(sent().map((event) => event.context)).toEqual([
    { a: 1, cause: 'TypeError: inner (reserve, /app/stock.ts:33:15)' },
    { a: 1, cause: 'plain' },
    { a: 1, b: 2 },
  ]);
});
