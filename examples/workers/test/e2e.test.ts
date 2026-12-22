import { once } from 'node:events';
import { get, type IncomingMessage } from 'node:http';
import { json } from 'node:stream/consumers';
import { type BugtrailClient, init } from 'bugtrail-sdk-web';
import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest';

const { url, projectId, ingestKey, readKey } = inject('server');

interface IssueView {
  id: string;
  type: string;
  message: string;
  culprit: string;
  eventCount: number;
  lastRelease: string;
}

let client: BugtrailClient;
beforeAll(() => {
  client = init({ url, key: ingestKey, release: '2.4.1', environment: 'test' });
});
afterAll(() => client.close());

/** Reads like a script would. A web page may not: the read API allows no other origins yet. */
async function read<T>(path: string, key = readKey): Promise<{ status: number; body: T }> {
  const request = get(`${url}/api/v1/${path}`, { headers: { authorization: `Bearer ${key}` } });
  const [response] = (await once(request, 'response')) as [IncomingMessage];
  return { status: response.statusCode ?? 0, body: (await json(response)) as T };
}
/** Events are stored when the queue delivers them, about two seconds after they are sent. */
const eventually = (check: () => Promise<void>) =>
  vi.waitFor(check, { timeout: 10_000, interval: 100 });

const issues = async () =>
  (await read<{ items: IssueView[] }>(`projects/${projectId}/issues`)).body.items;

// Each named function gives its errors one stable place in the code.
function applyCoupon(order: number) {
  return new TypeError(`Order ${order} has no coupon for jane@example.com`);
}
function openCart() {
  return new RangeError('Cart is full');
}
const throwUncaught = (error: Error) =>
  window.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));

it('carries browser errors through the Worker and D1 into grouped issues', async () => {
  throwUncaught(applyCoupon(17));
  throwUncaught(applyCoupon(98231));
  client.captureException(openCart());
  await client.flush();

  await eventually(async () => {
    const counts = (await issues()).map((issue) => [issue.type, issue.eventCount]);
    expect(Object.fromEntries(counts)).toEqual({ TypeError: 2, RangeError: 1 });
  });

  const coupon = (await issues()).find((issue) => issue.type === 'TypeError');
  expect(coupon?.message).toBe('Order 17 has no coupon for [redacted]');
  expect(coupon?.culprit).toContain('applyCoupon');
  expect(coupon?.lastRelease).toBe('2.4.1');
  const { trend: _trend, ...same } = coupon as IssueView & { trend: number[] };
  expect((await read(`issues/${coupon?.id}`)).body).toMatchObject({ ...same, releases: ['2.4.1'] });

  const { body } = await read<{ items: { id: string }[] }>(`issues/${coupon?.id}/events`);
  expect(body.items).toHaveLength(2);
  const event = await read(`events/${body.items[0]?.id}`);
  expect(event.body).toMatchObject({
    platform: 'web',
    environment: 'test',
    issueId: coupon?.id,
    context: { url: 'http://localhost:5173/checkout' },
  });
  expect(JSON.stringify(event.body)).not.toContain('jane@example.com');
});

const post = (body: unknown, key = ingestKey) =>
  fetch(`${url}/api/v1/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-bugtrail-key': key },
    body: JSON.stringify(body),
  });

it('counts an event once, however often it is sent', async () => {
  const event = {
    eventId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    platform: 'web',
    error: { type: 'ResentError', message: 'again' },
  };
  for (let i = 0; i < 3; i++) expect((await post({ events: [event] })).status).toBe(202);
  await post({ events: [{ ...event, eventId: crypto.randomUUID() }] });
  const count = async () => (await issues()).find((i) => i.type === 'ResentError')?.eventCount;
  await eventually(async () => expect(await count()).toBe(2));
  // Resends that were wrongly counted would show up with the next batch from the queue.
  await new Promise((resolve) => setTimeout(resolve, 2500));
  expect(await count()).toBe(2);
});

it('counts an error loop without storing every copy', async () => {
  const usage = async () =>
    (await read<{ stored: number; repeated: number }>(`projects/${projectId}/usage`)).body;
  const before = await usage();
  function render() {
    return new Error('Render loop');
  }
  for (let i = 0; i < 15; i++) client.captureException(render());
  await client.flush();

  const loop = async () => (await issues()).find((issue) => issue.message === 'Render loop');
  await eventually(async () => expect((await loop())?.eventCount).toBe(15));
  const after = await usage();
  expect([after.stored - before.stored, after.repeated - before.repeated]).toEqual([1, 14]);
  const { body } = await read<{ items: unknown[] }>(`issues/${(await loop())?.id}/events`);
  expect(body.items).toHaveLength(1);
});

it('keeps sending and reading apart', async () => {
  const before = await issues();
  expect((await post({ events: [] }, 'bt_ingest_wrong')).status).toBe(401);
  expect((await post({ events: [] }, readKey)).status).toBe(401);
  expect((await read('projects', ingestKey)).status).toBe(401);
  expect(await issues()).toEqual(before);
});

// Last, because it uses up this key's events for the current minute.
it('refuses a flood, and shows what was dropped', async () => {
  const flood = () => ({
    events: Array.from({ length: 20 }, () => ({
      eventId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      platform: 'web',
      error: { type: 'FloodError', message: 'flood' },
    })),
  });
  let refused: Response | undefined;
  for (let i = 0; i < 12 && !refused; i++) {
    const response = await post(flood());
    if (response.status === 429) refused = response;
  }
  expect(refused?.headers.get('retry-after')).toBe('60');
  await eventually(async () => {
    const { body } = await read<{ dropped: number }>(`projects/${projectId}/usage`);
    expect(body.dropped).toBeGreaterThan(0);
  });
});
