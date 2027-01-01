import { createBugtrail, createKey, createProject, type EventJob } from 'bugtrail-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from '../../core/test/memory-storage.js';
import { type LambdaHandler, toLambdaHandler } from '../src/index.js';

let memory: ReturnType<typeof memoryStorage>;
let handler: LambdaHandler;
let projectId: string;
let key: string;
const ui = {
  respond: (_method: string, pathname: string) =>
    pathname === '/'
      ? new Response(new Uint8Array([1, 2, 255]), {
          headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' },
        })
      : undefined,
};
beforeEach(async () => {
  memory = memoryStorage();
  projectId = (await createProject(memory.storage, { name: 'Shop' })).id;
  key = (await createKey(memory.storage, { type: 'ingest', name: 'w', projectIds: [projectId] }))
    .key;
  handler = toLambdaHandler(createBugtrail({ storage: memory.storage, onError: () => {} }), { ui });
});

const event = (message = '🐛') => ({
  eventId: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  platform: 'web' as const,
  error: { type: 'Error', message },
});
const body = () => JSON.stringify({ events: [event()] });
const issues = async () => (await memory.storage.listIssues(projectId, { limit: 9 })).items;

const v2 = (method: string, rawPath: string, more: object = {}) => ({
  version: '2.0',
  rawPath,
  rawQueryString: '',
  headers: { host: 'abc.lambda-url.eu-west-1.on.aws', 'x-bugtrail-key': key },
  requestContext: { domainName: 'x', http: { method, sourceIp: '1.2.3.4' } },
  isBase64Encoded: false,
  ...more,
});

it('answers a function URL, and has stored the error by then', async () => {
  const encoded = Buffer.from(body()).toString('base64');
  for (const sent of [{ body: body() }, { body: encoded, isBase64Encoded: true }]) {
    expect(await handler(v2('POST', '/api/v1/events', sent))).toMatchObject({
      statusCode: 202,
      body: expect.stringContaining('"accepted":1'),
      isBase64Encoded: false,
      headers: { 'access-control-allow-origin': '*' },
    });
  }
  expect(await issues()).toMatchObject([{ message: '🐛', eventCount: 2 }]);
});

it('gives the dashboard back as it is', async () => {
  expect(await handler(v2('GET', '/'))).toMatchObject({
    statusCode: 200,
    body: Buffer.from([1, 2, 255]).toString('base64'),
    isBase64Encoded: true,
    headers: { 'content-encoding': 'gzip' },
  });
});

describe('the other ways to call it', () => {
  const seen: [string, string, string | undefined][] = [];
  const echo = toLambdaHandler({
    fetch: async (request: Request, context: { clientIp?: string }) => {
      seen.push([request.url, request.headers.get('cookie') ?? '', context.clientIp]);
      const headers = new Headers([
        ['set-cookie', 'a=1'],
        ['set-cookie', 'b=2'],
      ]);
      return new Response(await request.text(), { headers });
    },
  } as never);

  it('reads cookies and queries, and sets cookies, in the form of each', async () => {
    const two = await echo(v2('GET', '/x', { rawQueryString: 'a=%20b', cookies: ['s=1', 't=2'] }));
    expect(two).toMatchObject({ cookies: ['a=1', 'b=2'] });
    const rest = {
      httpMethod: 'POST',
      path: '/x',
      headers: { Host: 'api.example.com', Cookie: 's=1' },
      multiValueHeaders: { Host: ['api.example.com'], Cookie: ['s=1'] },
      multiValueQueryStringParameters: { a: [' b', 'c&d'] },
      requestContext: { identity: { sourceIp: '5.6.7.8' } },
      body: 'hello',
    };
    expect(await echo(rest)).toMatchObject({
      body: 'hello',
      multiValueHeaders: { 'set-cookie': ['a=1', 'b=2'] },
    });
    const balancer = {
      httpMethod: 'GET',
      path: '/x',
      headers: {
        host: 'lb.example.com',
        'x-forwarded-proto': 'http',
        'x-forwarded-for': '6.6.6.6, 9.9.9.9',
      },
      queryStringParameters: { a: '%20b' },
      requestContext: { elb: { targetGroupArn: 'x' } },
      body: '',
    };
    expect(await echo(balancer)).toMatchObject({ headers: { 'set-cookie': 'a=1' } });
    expect(seen).toEqual([
      ['https://abc.lambda-url.eu-west-1.on.aws/x?a=%20b', 's=1; t=2', '1.2.3.4'],
      ['https://api.example.com/x?a=%20b&a=c%26d', 's=1', '5.6.7.8'],
      ['http://lb.example.com/x?a=%20b', '', '9.9.9.9'],
    ]);
  });
});

it('stores what comes from a queue, and names only what failed', async () => {
  const job = (message: string): EventJob => ({
    version: 1,
    projectId,
    receivedAt: Date.now(),
    event: event(message),
  });
  const record = (messageId: string, text: string) => ({
    eventSource: 'aws:sqs',
    messageId,
    body: text,
  });
  const complain = vi.spyOn(console, 'error').mockImplementation(() => {});
  const result = await handler({
    Records: [
      record('1', JSON.stringify(job('one'))),
      record('2', 'nonsense'),
      record('3', JSON.stringify({ ...job('three'), version: 2 })),
      record('4', JSON.stringify(job('four'))),
    ],
  });
  complain.mockRestore();
  expect(result).toEqual({
    batchItemFailures: [{ itemIdentifier: '2' }, { itemIdentifier: '3' }],
  });
  expect((await issues()).map(({ message }) => message).sort()).toEqual(['four', 'one']);
});

it('cleans up on a schedule, and refuses what it does not know', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  expect(await handler({ source: 'aws.events', 'detail-type': 'Scheduled Event' })).toMatchObject({
    complete: true,
  });
  log.mockRestore();
  await expect(handler({ hello: 1 })).rejects.toThrow('does not know this kind');
  await expect(handler({ Records: [{ eventSource: 'aws:s3' }] })).rejects.toThrow('does not know');
});
