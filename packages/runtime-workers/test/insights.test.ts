import { beforeAll, expect, it } from 'vitest';
import { Client, setUp } from './api-client.js';

let t: Awaited<ReturnType<typeof setUp>>;
let viewer: Client;
const path = (rest: string) => `projects/${t.project.id}/${rest}`;
const total = (data: number[]) => data.reduce((sum, count) => sum + count, 0);

beforeAll(async () => {
  t = await setUp();
  viewer = (await t.withRole('viewer')).client;
  const cart = { error: { type: 'RangeError', message: 'Cart is full' } };
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  await t.sendEvents(
    { ...cart, release: '1.0.0', environment: 'production' },
    { ...cart, release: '1.1.0', timestamp: yesterday },
    { error: { type: 'Error', message: 'Login failed' }, platform: 'android' },
  );
});

it('lists issues with their trend, filtered and sorted', async () => {
  const all = (await viewer.ok('GET', path('issues?sort=eventCount'))).items;
  expect(all.map((i: { eventCount: number }) => i.eventCount)).toEqual([2, 1]);
  expect(all[0].trend).toHaveLength(14);
  expect(all[0].trend.slice(-2)).toEqual([1, 1]);

  const find = async (query: string) => (await viewer.ok('GET', path(`issues?${query}`))).items;
  expect(await find('text=login&status=open&platform=android')).toHaveLength(1);
  expect(await find('status=resolved&status=ignored')).toHaveLength(0);
  expect(await find('release=1.1.0')).toHaveLength(1);
  expect((await viewer.get(path('issues?sort=message'))).status).toBe(400);
  expect((await viewer.ok('GET', `issues/${all[0].id}`)).releases.sort()).toEqual([
    '1.0.0',
    '1.1.0',
  ]);
});

it('lets an admin choose what is kept about people, apart from the limits', async () => {
  const admin = (await t.withRole('admin')).client;
  expect((await viewer.get(path('privacy'))).status).toBe(403);
  expect(await admin.ok('GET', path('privacy'))).toEqual({ storeUserId: true, storeIp: false });

  const chosen = { storeUserId: false, storeIp: true };
  await admin.ok('PUT', path('privacy'), chosen);
  await admin.ok('PUT', path('limits'), {
    maxEventsPerDay: 9,
    eventDays: null,
    samplePercent: null,
  });
  expect(await admin.ok('GET', path('privacy'))).toEqual(chosen);
  await admin.ok('PUT', path('privacy'), { storeUserId: true, storeIp: false });
  expect((await admin.ok('GET', path('limits'))).limits.maxEventsPerDay).toBe(9);
  expect((await admin.ok('GET', path('audit'))).items[0]).toMatchObject({
    action: 'project.privacy',
    detail: 'user IDs on, IP addresses off',
  });
  await admin.ok('PUT', path('limits'), {
    maxEventsPerDay: null,
    eventDays: null,
    samplePercent: null,
  });
});

it('charts events by platform', async () => {
  const stats = await viewer.ok('GET', path('stats?days=7'));
  expect(stats).toMatchObject({ bucketHours: 6, buckets: 28 });
  const series = stats.series as { platform: string; data: number[] }[];
  expect(series.map((s) => [s.platform, total(s.data)])).toEqual([
    ['web', 2],
    ['android', 1],
  ]);
  expect((await viewer.get(path('stats?days=8'))).status).toBe(400);
  expect((await viewer.get(path('stats?days=constructor'))).status).toBe(400);

  const [issue] = (await viewer.ok('GET', path('issues?text=cart'))).items;
  expect(total((await viewer.ok('GET', `issues/${issue.id}/stats?days=30`)).data)).toBe(2);
});

it('offers what can be filtered by', async () => {
  expect(await viewer.ok('GET', path('facets'))).toMatchObject({
    releases: expect.arrayContaining(['1.0.0', '1.1.0']),
    environments: ['production'],
    statusCounts: { open: 2 },
  });
});

it('sums up projects and health for whoever may see them', async () => {
  expect((await viewer.ok('GET', 'projects')).items).toMatchObject([
    { role: 'viewer', activeIssues: 2, eventsToday: 3, repeatedToday: 0, maxEventsPerDay: 5000 },
  ]);
  await t.storage.setProjectLimits(t.project.id, { maxEventsPerDay: 100 });
  expect((await viewer.ok('GET', 'projects')).items[0].maxEventsPerDay).toBe(100);
  await t.storage.setProjectLimits(t.project.id, {});

  await t.app.runMaintenance();
  const health = await viewer.ok('GET', 'health');
  expect(health.projects).toMatchObject([{ id: t.project.id, stored: 3, dropped: 0 }]);
  expect(health.lastMaintenance).toMatchObject({ complete: true });
  expect(health.database.maxBytes).toBe(500_000_000);
  expect(health.database.bytes).toBeGreaterThan(0);

  const stranger = (await t.person()).client;
  expect((await stranger.ok('GET', 'health')).projects).toEqual([]);
  for (const rest of ['stats', 'facets', 'issues']) {
    expect((await stranger.get(path(rest))).status).toBe(404);
  }
});

it('reports events that could not be stored, once the database works again', async () => {
  const { recordEvent } = t.storage;
  t.storage.recordEvent = () => Promise.reject(new Error('expected in this test'));
  await t.sendEvents({}, {});
  t.storage.recordEvent = recordEvent;
  await t.sendEvents({});
  const { failures } = await viewer.ok('GET', 'health');
  expect(failures.at(-1).count).toBe(2);
});

it('creates a key that stops working at a set time', async () => {
  const admin = (await t.withRole('admin')).client;
  const create = (expiresAt: string) =>
    admin.post(path('keys'), { type: 'read', name: 'report', expiresAt });
  expect((await create(new Date(Date.now() - 1000).toISOString())).status).toBe(400);

  const soon = Date.now() + 1500;
  const { status, body } = await create(new Date(soon).toISOString());
  expect([status, body.expiresAt]).toEqual([201, soon]);
  const read = () =>
    new Client(t.app).send('GET', path('issues'), undefined, {
      authorization: `Bearer ${body.key}`,
    });
  expect((await read()).status).toBe(200);
  await new Promise((resolve) => setTimeout(resolve, soon - Date.now() + 10));
  expect((await read()).status).toBe(401);
});

it('counts affected users, and forgets one with their data', async () => {
  const admin = (await t.withRole('admin')).client;
  const error = { type: 'Error', message: 'Users see this' };
  await t.sendEvents(
    { error, userId: 'u1' },
    { error, userId: 'u1', installId: 'i1' },
    { error, installId: 'i1' },
    { error, userId: 'u2' },
    { error },
  );
  const users = async () =>
    (await viewer.ok('GET', path('issues?text=users see'))).items[0].userCount;
  expect(await users()).toBe(3);
  await admin.ok('POST', path('data/delete'), { userId: 'u1' });
  expect(await users()).toBe(2);
  await admin.ok('POST', path('data/delete'), { text: 'users see' });
});
