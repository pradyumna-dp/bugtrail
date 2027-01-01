import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type BugtrailConfig, createBugtrail, createKey, createProject } from '../src/index.js';
import { memoryStorage } from './memory-storage.js';

let memory: ReturnType<typeof memoryStorage>;
let projectId: string;
let key: string;
const onError = vi.fn();
beforeEach(async () => {
  onError.mockReset();
  memory = memoryStorage();
  projectId = (await createProject(memory.storage, { name: 'Shop' })).id;
  key = (await createKey(memory.storage, { type: 'ingest', name: 'go', projectIds: [projectId] }))
    .key;
});

const post = (
  signal: 'logs' | 'traces',
  body: BodyInit,
  headers: Record<string, string> = {},
  config: Partial<BugtrailConfig> = {},
) =>
  createBugtrail({ storage: memory.storage, onError, ...config }).fetch(
    new Request(`https://errors.example.com${config.basePath ?? ''}/otlp/v1/${signal}`, {
      method: 'POST',
      headers: { 'x-bugtrail-key': key, 'content-type': 'application/x-protobuf', ...headers },
      body,
    }),
  );
const postJson = (signal: 'logs' | 'traces', body: unknown, config?: Partial<BugtrailConfig>) =>
  post(signal, JSON.stringify(body), { 'content-type': 'application/json' }, config);

async function stored() {
  const { items } = await memory.storage.listIssues(projectId, { limit: 50 });
  const events = await Promise.all(
    items.map(async ({ id }) => (await memory.storage.listEvents(id, { limit: 5 })).items),
  );
  return events.flat().map(({ payload }) => payload);
}

const attributes = (values: Record<string, string | number | boolean>) =>
  Object.entries(values).map(([name, value]) => ({
    key: name,
    value:
      typeof value === 'string'
        ? { stringValue: value }
        : typeof value === 'number'
          ? { intValue: String(value) }
          : { boolValue: value },
  }));
const NOW = BigInt(Date.now()) * 1_000_000n + 123_456n;
const TRACE = '5B8EFFF798038103D269B633813FC60C';

const resource = {
  attributes: attributes({
    'service.name': 'checkout',
    'service.version': '1.4.0',
    'deployment.environment.name': 'production',
    'telemetry.sdk.language': 'go',
    'host.name': 'web-1',
  }),
};
const exception = {
  timeUnixNano: String(NOW),
  name: 'exception',
  attributes: attributes({
    'exception.type': '*errors.errorString',
    'exception.message': 'card 4111 1111 1111 1111 was refused for me@example.com',
    'exception.stacktrace':
      'goroutine 1 [running]:\nmain.pay(0x1)\n\t/app/pay.go:42 +0x1d5\nmain.main()\n\t/app/main.go:7 +0x1\n',
  }),
};
const traces = (...spans: object[]) => ({
  resourceSpans: [{ resource, scopeSpans: [{ scope: { name: 'shop' }, spans }] }],
});
const span = (more: object = {}) => ({
  traceId: TRACE,
  spanId: 'EEE19B7EC3C1B174',
  name: 'POST /pay',
  kind: 2,
  attributes: attributes({
    'http.request.method': 'POST',
    'url.full': 'https://shop.example.com/pay?code=abc',
    'client.address': '10.1.2.3',
    'enduser.id': 'u1',
  }),
  events: [exception],
  ...more,
});

describe('traces', () => {
  it('takes the exceptions of spans, in the words of Bugtrail', async () => {
    const response = await postJson('traces', traces(span()));
    expect([response.status, await response.json()]).toEqual([200, {}]);
    expect(await stored()).toEqual([
      {
        eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        timestamp: new Date(Number(NOW / 1_000_000n)).toISOString(),
        platform: 'go',
        release: '1.4.0',
        environment: 'production',
        traceId: TRACE.toLowerCase(),
        userId: 'u1',
        error: {
          type: '*errors.errorString',
          message: 'card [redacted] was refused for [redacted]',
          frames: [
            { function: 'main.pay', file: '/app/pay.go', line: 42 },
            { function: 'main.main', file: '/app/main.go', line: 7 },
          ],
        },
        context: {
          'http.request.method': 'POST',
          'url.full': 'https://shop.example.com/pay',
          span: 'POST /pay',
          'host.name': 'web-1',
        },
        tags: { service: 'checkout' },
      },
    ]);
  });

  it('counts a repeated request and a repeated exception once', async () => {
    const body = traces(span(), span({ spanId: '0000000000000001', name: 'outer' }));
    await postJson('traces', body);
    await postJson('traces', body);
    expect((await memory.storage.listIssues(projectId, { limit: 5 })).items).toMatchObject([
      { eventCount: 1 },
    ]);
  });

  it('ignores everything that is no error', async () => {
    const quiet = span({ events: [{ name: 'cache miss', attributes: [] }], status: { code: 2 } });
    for (const body of [traces(quiet), { resourceSpans: [] }, {}]) {
      expect((await postJson('traces', body)).status).toBe(200);
    }
    expect(await stored()).toEqual([]);
  });
});

describe('logs', () => {
  const logs = (...logRecords: object[]) => ({
    resourceLogs: [{ resource, scopeLogs: [{ scope: { name: 'shop::cart' }, logRecords }] }],
  });

  it('takes exceptions and error logs, and no warnings', async () => {
    const response = await postJson(
      'logs',
      logs(
        { severityNumber: 17, body: { stringValue: 'could not save order 17' } },
        { severityNumber: 9, body: { stringValue: 'started' } },
        {
          severityNumber: 13,
          attributes: attributes({ 'exception.type': 'Expected', 'exception.message': 'fine' }),
        },
        {
          observedTimeUnixNano: String(NOW),
          body: { stringValue: 'request failed' },
          attributes: attributes({ 'exception.type': 'Refused', 'exception.message': 'no' }),
        },
      ),
    );
    expect(response.status).toBe(200);
    const events = await stored();
    expect(events.map(({ error }) => `${error.type}: ${error.message}`).sort()).toEqual([
      'Error: could not save order 17',
      'Refused: no',
    ]);
    expect(events.find(({ error }) => error.type === 'Refused')?.context).toMatchObject({
      log: 'request failed',
      logger: 'shop::cart',
    });
  });
});

/** Just enough protobuf to write what an exporter sends. */
const varint = (value: number): number[] =>
  value > 127 ? [(value % 128) | 128, ...varint(Math.floor(value / 128))] : [value];
const bytes = (field: number, value: string | number[] | Uint8Array): number[] => {
  const data = typeof value === 'string' ? [...new TextEncoder().encode(value)] : [...value];
  return [(field << 3) | 2, ...varint(data.length), ...data];
};
const time = (field: number) => {
  const data = new Uint8Array(8);
  new DataView(data.buffer).setBigUint64(0, NOW, true);
  return [(field << 3) | 1, ...data];
};
const pair = (field: number, name: string, value: string) =>
  bytes(field, [...bytes(1, name), ...bytes(2, bytes(1, value))]);
const binary = (message = 'boom 🐛') => {
  const event = [
    ...time(1),
    ...bytes(2, 'exception'),
    ...pair(3, 'exception.type', 'Refused'),
    ...pair(3, 'exception.message', message),
  ];
  const one = [
    ...bytes(
      1,
      Array.from({ length: 16 }, (_, i) => i + 1),
    ),
    ...bytes(5, 'pay'),
    ...[6 << 3, 2], // kind
    ...time(7),
    ...pair(9, 'http.route', '/pay'),
    ...bytes(11, event),
    ...bytes(15, [3 << 3, 2]), // status
    ...[0x85, 0x01, 1, 0, 0, 0], // flags, a field of 32 bits
  ];
  return new Uint8Array(
    bytes(1, [...bytes(1, pair(1, 'telemetry.sdk.language', 'rust')), ...bytes(2, bytes(2, one))]),
  );
};

describe('protobuf', () => {
  it('reads what exporters send by default, also compressed', async () => {
    const plain = await post('traces', binary());
    expect(plain.headers.get('content-type')).toBe('application/x-protobuf');
    expect((await plain.arrayBuffer()).byteLength).toBe(0);
    const gzip = new Response(binary('other')).body?.pipeThrough(new CompressionStream('gzip'));
    const packed = await new Response(gzip).arrayBuffer();
    expect((await post('traces', packed, { 'content-encoding': 'gzip' })).status).toBe(200);
    const events = await stored();
    expect(events.map(({ error }) => error.message).sort()).toEqual(['boom 🐛', 'other']);
    expect(events[0]).toMatchObject({
      platform: 'rust',
      traceId: '0102030405060708090a0b0c0d0e0f10',
      context: { 'http.route': '/pay', span: 'pay' },
    });
  });

  it('refuses nonsense, and never fails on it', async () => {
    const good = binary();
    for (let cut = 1; cut < good.length; cut += 3) {
      expect([200, 400]).toContain((await post('traces', good.slice(0, cut))).status);
      const broken = good.slice();
      broken[cut] = (broken[cut] ?? 0) ^ 0x55;
      expect([200, 400]).toContain((await post('traces', broken)).status);
    }
    let deep: number[] = [];
    for (let i = 0; i < 200; i++) deep = bytes(5, bytes(1, deep));
    const log = bytes(1, bytes(2, bytes(2, bytes(5, deep))));
    expect((await post('logs', new Uint8Array(log))).status).toBe(400);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('limits and keys', () => {
  it('answers in the form that an exporter understands', async () => {
    const wrong = await post('logs', binary(), { 'x-bugtrail-key': 'bt_ingest_wrong' });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('content-type')).toBe('application/x-protobuf');
    expect(new TextDecoder().decode((await wrong.bytes()).subarray(2))).toContain('ingest key');
    const json = await postJson('logs', '{');
    expect(json.status).toBe(200);
    const bad = await post('logs', '{', { 'content-type': 'application/json' });
    expect([bad.status, await bad.json()]).toEqual([
      400,
      { message: 'The body is not valid OTLP JSON' },
    ]);
    expect((await post('logs', 'x', { 'content-encoding': 'br' })).status).toBe(415);
  });

  it('limits the size after unpacking', async () => {
    const zeros = new Response(new Uint8Array(1_000_000)).body?.pipeThrough(
      new CompressionStream('gzip'),
    );
    const body = await new Response(zeros).arrayBuffer();
    expect(body.byteLength).toBeLessThan(5000);
    const config = { limits: { maxOtlpBodyBytes: 10_000 } };
    const response = await post('logs', body, { 'content-encoding': 'gzip' }, config);
    expect(response.status).toBe(413);
    const broken = await post('logs', 'not gzip', { 'content-encoding': 'gzip' });
    expect(broken.status).toBe(400);
  });

  it('says how many errors it did not take', async () => {
    const many = Array.from({ length: 5 }, (_, i) => ({
      ...exception,
      attributes: attributes({ 'exception.type': 'Many', 'exception.message': `m${i}` }),
    }));
    const config = { limits: { maxOtlpErrorsPerBatch: 3 } };
    const response = await postJson('traces', traces(span({ events: many })), config);
    expect(await response.json()).toEqual({
      partialSuccess: { rejectedSpans: '2', errorMessage: 'Send at most 3 errors at once' },
    });
  });

  it('works on a path, and answers a browser before it sends', async () => {
    const config = { basePath: '/bugtrail' };
    expect((await postJson('traces', traces(span()), config)).status).toBe(200);
    const bugtrail = createBugtrail({ storage: memory.storage });
    const asked = await bugtrail.fetch(
      new Request('https://errors.example.com/otlp/v1/traces', { method: 'OPTIONS' }),
    );
    expect(asked.status).toBe(204);
    expect(asked.headers.get('access-control-allow-headers')).toContain('content-encoding');
  });
});
