import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BugtrailClient, type BugtrailOptions, init, type SdkEvent } from '../src/index.js';

const schemaPath = resolve(import.meta.dirname, '../../../spec/schema/event-batch.schema.json');
const ajv = new Ajv2020({ allowUnionTypes: true });
formats.default(ajv);
const matchesSchema = ajv.compile(JSON.parse(readFileSync(schemaPath, 'utf8')) as object);

const server = vi.fn<typeof fetch>();
let client: BugtrailClient;

const start = (options: Partial<BugtrailOptions> = {}) => {
  client = init({ url: 'https://errors.example.com/', key: 'bt_ingest_x', ...options });
  return client;
};
const respond = (status: number) => async () => new Response('{}', { status });
const bodies = () => server.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
const sent = (): SdkEvent[] => bodies().flatMap((body) => body.events);

beforeEach(() => {
  vi.useFakeTimers();
  server.mockReset().mockImplementation(respond(202));
  vi.stubGlobal('fetch', server);
});

afterEach(() => {
  client.close();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('capturing', () => {
  it('sends a caught error in the shared event format', async () => {
    start({ release: '2.4.1', environment: 'test', userId: 'u1', tags: { app: 'shop' } });
    client.captureException(new TypeError('boom'), { tags: { feature: 'checkout' } });
    await client.flush();

    const [url, request] = server.mock.calls[0] ?? [];
    expect(url).toBe('https://errors.example.com/api/v1/events');
    expect(request).toMatchObject({ method: 'POST', headers: { 'x-bugtrail-key': 'bt_ingest_x' } });
    expect(bodies().map((body) => [matchesSchema(body), matchesSchema.errors])).toEqual([
      [true, null],
    ]);
    expect(sent()[0]).toMatchObject({
      platform: 'web',
      release: '2.4.1',
      environment: 'test',
      userId: 'u1',
      error: { type: 'TypeError', message: 'boom' },
      context: { url: location.href },
      tags: { app: 'shop', feature: 'checkout' },
    });
    expect(sent()[0]?.error.frames.length).toBeGreaterThan(0);
  });

  it('sends the same random install ID until it is turned off', async () => {
    localStorage.clear();
    const id = start().getInstallId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    client.close();

    expect(start().getInstallId()).toBe(id);
    client.captureException(new Error('boom'));
    await client.flush();
    expect(sent()[0]).toMatchObject({ installId: id });
    expect(matchesSchema(bodies()[0])).toBe(true);
    client.close();

    expect(start({ installId: false }).getInstallId()).toBeNull();
    client.captureException(new Error('again'));
    await client.flush();
    expect(sent()[1]).not.toHaveProperty('installId');
    expect(localStorage.getItem('bugtrail.installId')).toBeNull();
  });

  it('reports uncaught errors and rejections until closed', async () => {
    start();
    window.dispatchEvent(new ErrorEvent('error', { error: new RangeError('uncaught') }));
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'nope' }));
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'Script error.',
        filename: 'https://x.co/a.js',
        lineno: 3,
      }),
    );
    await client.flush();
    expect(sent().map((e) => [e.error.type, e.error.message])).toEqual([
      ['RangeError', 'uncaught'],
      ['UnhandledRejection', 'nope'],
      ['Error', 'Script error.'],
    ]);
    expect(sent()[2]?.context.source).toBe('https://x.co/a.js:3');

    client.close();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('late') }));
    await client.flush();
    expect(server).toHaveBeenCalledTimes(3);
  });

  it('reports an error once when it is captured and rethrown', async () => {
    start();
    const error = new Error('twice');
    client.captureException(error);
    window.dispatchEvent(new ErrorEvent('error', { error }));
    await client.flush();
    expect(sent()).toHaveLength(1);
  });

  it('never throws, whatever was thrown', async () => {
    start();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const hostile = {
      get message(): string {
        throw new Error('gotcha');
      },
    };
    for (const value of [undefined, null, 0, 'text', { code: 7 }, cyclic, Symbol('s'), hostile]) {
      expect(() => client.captureException(value)).not.toThrow();
    }
    await client.flush();
    expect(sent().map((e) => e.error.message)).toEqual([
      'undefined',
      'null',
      '0',
      'text',
      '{"code":7}',
      '[object Object]',
      'Symbol(s)',
    ]);
    for (const body of bodies()) expect(matchesSchema(body)).toBe(true);
  });

  it('makes valid event IDs on plain HTTP pages', async () => {
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    start();
    client.captureException(new Error('x'));
    await client.flush();
    expect(matchesSchema(bodies()[0])).toBe(true);
  });
});

describe('failed requests', () => {
  /** The app's own server, next to Bugtrail's. */
  const answer = (api: () => Promise<Response>) =>
    server.mockImplementation(async (input) =>
      String(input).startsWith('https://errors.') ? new Response('{}', { status: 202 }) : api(),
    );
  const reported = () =>
    server.mock.calls
      .filter(([input]) => String(input).startsWith('https://errors.'))
      .flatMap(([, init]) => JSON.parse(String(init?.body)).events as SdkEvent[]);

  it('are left alone unless asked for', async () => {
    answer(respond(503));
    start();
    expect(window.fetch).toBe(server);
    await fetch('https://api.a.co/orders');
    await client.flush();
    expect(reported()).toEqual([]);
  });

  it('are reported with where they were made, and without their query', async () => {
    answer(respond(503));
    start({ failedRequests: true });
    async function loadOrders() {
      return fetch('https://sam:pw@api.a.co/orders/17?token=secret#x', { method: 'post' });
    }
    expect((await loadOrders()).status).toBe(503);
    await fetch(new URL('/cart?id=1', location.href));
    await client.flush();
    expect(reported().map(({ error }) => `${error.type}: ${error.message}`)).toEqual([
      'FailedRequest: POST api.a.co/orders/17 answered 503',
      'FailedRequest: GET /cart answered 503',
    ]);
    const [first] = reported();
    expect(first?.error.frames[0]?.function).toContain('loadOrders');
    expect(first?.context).toMatchObject({
      request: 'POST https://api.a.co/orders/17',
      status: 503,
    });
    expect(JSON.stringify(reported())).not.toMatch(/secret|sam|pw/);
  });

  it('are not reported when the answer is below 500, or the address is not wanted', async () => {
    answer(respond(404));
    start({ failedRequests: (url) => !url.includes('ads.') });
    await fetch('https://api.a.co/orders');
    answer(respond(500));
    await fetch('https://ads.a.co/banner');
    await client.flush();
    expect(reported()).toEqual([]);
  });

  it('are reported once when there is no answer, also if nobody catches it', async () => {
    const failure = new TypeError('Failed to fetch');
    answer(() => Promise.reject(failure));
    start({ failedRequests: true });
    await expect(fetch('https://api.a.co/orders')).rejects.toBe(failure);
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: failure }));
    await client.flush();
    expect(reported().map(({ error }) => error.message)).toEqual([
      'GET api.a.co/orders got no answer',
    ]);
  });

  it('are expected when the app cancels them or the device is offline', async () => {
    start({ failedRequests: true });
    answer(() => Promise.reject(new DOMException('stop', 'AbortError')));
    await fetch('https://api.a.co/a').catch(() => {});
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    answer(() => Promise.reject(new TypeError('Failed to fetch')));
    await fetch('https://api.a.co/b').catch(() => {});
    vi.restoreAllMocks();
    await client.flush();
    expect(reported()).toEqual([]);
  });

  it('are seen in XMLHttpRequest too, until the client is closed', async () => {
    const { open, send } = XMLHttpRequest.prototype;
    // Answers at once, without a network.
    XMLHttpRequest.prototype.send = function () {
      Object.defineProperty(this, 'status', { value: 502 });
      this.dispatchEvent(new Event('load'));
    };
    const faked = XMLHttpRequest.prototype.send;
    try {
      start({ failedRequests: true });
      const request = new XMLHttpRequest();
      request.open('get', 'https://api.a.co/legacy');
      request.send();
      await client.flush();
      expect(reported().map(({ error }) => error.message)).toEqual([
        'GET api.a.co/legacy answered 502',
      ]);
      client.close();
      expect([XMLHttpRequest.prototype.open, XMLHttpRequest.prototype.send]).toEqual([open, faked]);
      expect(window.fetch).toBe(server);
    } finally {
      Object.assign(XMLHttpRequest.prototype, { open, send });
    }
  });
});

describe('delivery', () => {
  it.each<[string, () => Promise<Response>]>([
    ['a server error', respond(500)],
    ['a network failure', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('retries after %s, keeping the event ID', async (_, failure) => {
    server.mockImplementationOnce(failure);
    start();
    client.captureException(new Error('x'));
    await vi.advanceTimersByTimeAsync(1000);
    await client.flush();
    expect(server).toHaveBeenCalledTimes(2);
    expect(new Set(sent().map((e) => e.eventId)).size).toBe(1);
  });

  const limit = (retryAfter?: string) => async () =>
    new Response('{}', {
      status: 429,
      headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
    });

  it.each<[string, string | undefined, number]>([
    ['as long as the server asks', '30', 30_000],
    ['a minute when the server does not say', undefined, 60_000],
    ['an hour at most', '43200', 3_600_000],
  ])('waits %s after a rate limit', async (_, retryAfter, wait) => {
    server.mockImplementationOnce(limit(retryAfter));
    start();
    client.captureException(new Error('first'));
    client.captureException(new Error('second'));
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(server).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(wait * 0.2 + 1);
    expect(sent().map((e) => e.error.message)).toEqual(['first', 'first', 'second']);
  });

  it('does not hold up flush while it waits', async () => {
    server.mockImplementation(limit('43200'));
    start();
    client.captureException(new Error('x'));
    const flushed = vi.fn();
    void client.flush().then(flushed);
    await vi.advanceTimersByTimeAsync(4999);
    expect(flushed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(flushed).toHaveBeenCalled();
  });

  it('does not retry a refusal', async () => {
    server.mockImplementation(respond(401));
    start();
    client.captureException(new Error('x'));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(server).toHaveBeenCalledTimes(1);
  });

  it('gives up after four tries, pauses, then goes on with the next event', async () => {
    server.mockImplementation(respond(503));
    start();
    client.captureException(new Error('first'));
    client.captureException(new Error('second'));
    await vi.advanceTimersByTimeAsync(13_000);
    expect(sent().map((e) => e.error.message)).toEqual(Array(4).fill('first'));
    server.mockImplementation(respond(202));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(server).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent().at(-1)?.error.message).toBe('second');
  });

  it('keeps events while the browser is offline', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    start();
    client.captureException(new Error('first'));
    client.captureException(new Error('second'));
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(server).not.toHaveBeenCalled();
    onLine.mockRestore();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(100);
    expect(sent().map((e) => e.error.message)).toEqual(['first', 'second']);
  });

  it('caps the queue during an error loop', async () => {
    start();
    for (let i = 0; i < 1000; i++) client.captureException(new Error(`loop ${i}`));
    await client.flush();
    expect(server.mock.calls.length).toBeLessThanOrEqual(31);
  });
});
