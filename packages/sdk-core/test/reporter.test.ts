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

it('sends the frames of the source during development, or the built ones if that fails', async () => {
  const inner = new Error('inner');
  inner.stack = 'Error: inner\n    at c (/app/c.ts:9:9)';
  const outer = new Error('outer', { cause: inner });
  outer.stack = 'Error: outer\n    at a (/app/a.ts:1:1)\n    at b (/app/b.ts:2:2)';
  const mapFrames = vi.fn(async (frames: { line?: number }[]) =>
    frames.map((frame) => ({ ...frame, line: (frame.line ?? 0) + 100 })),
  );
  const create = () =>
    createReporter(
      { url: 'https://errors.example.com', key: 'k' },
      {
        platform: 'web',
        patient: true,
        context: () => ({}),
        fetch: server,
        mapFrames: () => mapFrames,
      },
    );
  const first = create();
  first.capture(outer);
  await first.flush();
  expect(sent()[0]).toMatchObject({
    error: { frames: [{ line: 101 }, { line: 102 }] },
    context: { cause: 'Error: inner (c, /app/c.ts:109:9)' },
  });
  expect(sent()[0].error.frames).toHaveLength(2);

  server.mockClear();
  mapFrames.mockRejectedValueOnce(new Error('the development server is gone'));
  const second = create();
  second.capture(outer);
  await second.flush();
  expect(sent()[0]).toMatchObject({
    error: { frames: [{ line: 1 }, { line: 2 }] },
    context: { cause: 'Error: inner (c, /app/c.ts:9:9)' },
  });
});
