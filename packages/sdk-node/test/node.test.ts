import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expressErrorHandler, init, type SdkEvent } from '../src/index.js';

let server: Server;
let url: string;
let status = 202;
let events: SdkEvent[] = [];

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    events.push(...JSON.parse(body).events);
    response.writeHead(status).end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());
beforeEach(() => {
  events = [];
  status = 202;
});

describe('in this process', () => {
  const start = () => init({ url, key: 'k', release: '1.0.0', uncaught: false });

  it('reports a caught error with its request, but not the query', async () => {
    const client = start();
    client.captureException(new Error('boom', { cause: new TypeError('no route') }), {
      userId: 'u1',
      request: { method: 'GET', url: '/', originalUrl: '/orders/7?token=secret' },
    });
    await client.flush();
    expect(events).toMatchObject([
      {
        platform: 'node',
        userId: 'u1',
        error: { type: 'Error', message: 'boom' },
        context: {
          method: 'GET',
          path: '/orders/7',
          cause: expect.stringMatching(/^TypeError: no route \(.*node\.test\.ts:\d+:\d+\)$/),
        },
      },
    ]);
    expect(events[0]?.context.runtime).toBe(`node ${process.versions.node}`);
    expect(events[0]?.error.frames[0]?.file).toContain('node.test.ts');
  });

  it('passes route errors on, and leaves out mistakes of the caller', async () => {
    const client = start();
    const handler = expressErrorHandler(client);
    expect(handler).toHaveLength(4);
    const passedOn: unknown[] = [];
    const notFound = Object.assign(new Error('not found'), { status: 404 });
    for (const error of [new Error('broken'), notFound]) {
      handler(error, { method: 'GET', url: '/a' }, {}, (e) => passedOn.push(e));
    }
    await client.flush();
    expect(passedOn).toHaveLength(2);
    expect(events.map((event) => event.error.message)).toEqual(['broken']);
  });
});

describe('a process of its own', () => {
  const entry = new URL('../dist/index.js', import.meta.url).href;
  const run = (code: string) =>
    new Promise<{ code: number; stderr: string; ms: number }>((resolve) => {
      const started = Date.now();
      const script = `import { init } from ${JSON.stringify(entry)};
        const client = init({ url: ${JSON.stringify(url)}, key: 'k' });\n${code}`;
      execFile(
        process.execPath,
        ['--input-type=module', '-e', script],
        { cwd: fileURLToPath(new URL('.', import.meta.url)), timeout: 15_000 },
        (error, _stdout, stderr) =>
          resolve({ code: Number(error?.code ?? 0), stderr, ms: Date.now() - started }),
      );
    });

  it.each([
    ['an uncaught exception', "setTimeout(() => { throw new RangeError('gone'); });", 'RangeError'],
    ['an unhandled rejection', "Promise.reject(new RangeError('gone'));", 'RangeError'],
  ])('reports %s, prints it and exits with 1', async (_, code, type) => {
    const result = await run(code);
    expect(events).toMatchObject([
      { error: { type, message: 'gone' }, context: { uncaught: true } },
    ]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('gone');
  });

  it('leaves the decision to an app with its own handler', async () => {
    const result = await run(
      "process.on('uncaughtException', () => {}); setTimeout(() => { throw new Error('kept'); });",
    );
    expect(events).toMatchObject([{ error: { message: 'kept' } }]);
    expect(result.code).toBe(0);
  });

  it('sends before a script ends, but does not keep it up for retries', async () => {
    await run("client.captureException(new Error('last'));");
    expect(events).toMatchObject([{ error: { message: 'last' } }]);
    status = 503;
    const result = await run("client.captureException(new Error('late'));");
    expect(result.ms).toBeLessThan(3000);
  });
});
