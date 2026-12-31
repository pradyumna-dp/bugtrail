import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type BugtrailConfig,
  createBugtrail,
  createKey,
  createProject,
  memoryRateLimiter,
  type RateLimiter,
} from '../src/index.js';
import { memoryStorage } from './memory-storage.js';

const BASE = 'https://errors.example.com/api/v1';
const NOON = Date.UTC(2026, 0, 1, 12);

let memory: ReturnType<typeof memoryStorage>;
let projectId: string;
let key: string;
let readKey: string;
const onError = vi.fn();

beforeEach(async () => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  onError.mockReset();
  memory = memoryStorage();
  projectId = (await createProject(memory.storage, { name: 'Shop' })).id;
  const projectIds = [projectId];
  key = (await createKey(memory.storage, { type: 'ingest', name: 'web', projectIds })).key;
  readKey = (await createKey(memory.storage, { type: 'read', name: 'ui', projectIds })).key;
});
afterEach(() => vi.useRealTimers());

function start(config: Partial<BugtrailConfig> = {}) {
  const app = createBugtrail({ storage: memory.storage, onError, ...config });
  const send = (count = 1, sendKey = key) =>
    app.fetch(
      new Request(`${BASE}/events`, {
        method: 'POST',
        headers: { 'x-bugtrail-key': sendKey },
        body: JSON.stringify({
          events: Array.from({ length: count }, () => ({
            eventId: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            platform: 'web',
            error: { type: 'Error', message: 'boom' },
          })),
        }),
      }),
    );
  return { app, send };
}
it('counts what an app says it lost, within reason', async () => {
  const { app } = start();
  const send = (dropped: unknown) =>
    app.fetch(
      new Request(`${BASE}/events`, {
        method: 'POST',
        headers: { 'x-bugtrail-key': key },
        body: JSON.stringify({
          events: [
            {
              eventId: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
              platform: 'android',
              error: { type: 'Error', message: 'boom' },
            },
          ],
          dropped,
        }),
      }),
    );
  const today = Math.floor(NOON / 86_400_000);
  const reports: [unknown, object | null][] = [
    [
      { count: 3, since: '2025-12-30T10:00:00Z' },
      { day: today - 2, count: 3 },
    ],
    [
      { count: 1e9, since: '1999-01-01T00:00:00Z' },
      { day: today - 30, count: 10_000 },
    ],
    [
      { count: 1, since: '2030-01-01T00:00:00Z' },
      { day: today, count: 1 },
    ],
    [{ count: -1, since: 'yesterday' }, null],
  ];
  for (const [report, expected] of reports) {
    memory.lost.length = 0;
    expect((await send(report)).status).toBe(202);
    expect(memory.lost).toEqual(expected ? [{ platform: 'android', ...expected }] : []);
  }
});

describe('privacy', () => {
  const sendAs = async (platform: string, settings = {}) => {
    await memory.storage.setProjectLimits(projectId, settings);
    const { app } = start();
    const events = [
      {
        eventId: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        platform,
        userId: 'user-7',
        installId: 'aa11',
        // Nobody can claim to come from somewhere else.
        ip: '9.9.9.9',
        error: { type: 'Error', message: 'boom' },
      },
    ];
    const request = new Request(`${BASE}/events`, {
      method: 'POST',
      headers: { 'x-bugtrail-key': key },
      body: JSON.stringify({ events }),
    });
    expect((await app.fetch(request, { clientIp: '203.0.113.7' })).status).toBe(202);
    return memory.events.at(-1)?.payload;
  };

  it('keeps user IDs and no IP address unless the project says otherwise', async () => {
    expect(await sendAs('web')).toMatchObject({ userId: 'user-7', installId: 'aa11' });
    expect(memory.events[0]?.payload).not.toHaveProperty('ip');

    const other = await sendAs('web', { storeUserId: false, storeIp: true });
    expect(other).toMatchObject({ ip: '203.0.113.7', installId: 'aa11' });
    expect(other).not.toHaveProperty('userId');
    expect(await sendAs('node', { storeIp: true })).not.toHaveProperty('ip');
  });

  it('keeps no user ID while it cannot ask for the settings', async () => {
    memory.storage.getProjectLimits = async () => {
      throw new Error('database is down');
    };
    expect(await sendAs('web')).not.toHaveProperty('userId');
    expect(onError).toHaveBeenCalled();
  });
});

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

describe('rate limit', () => {
  const limited = () => start({ rateLimiter: memoryRateLimiter({ eventsPerMinute: 3 }) });

  it('refuses events over the limit until the next minute', async () => {
    const { send } = limited();
    for (let i = 0; i < 3; i++) expect((await send()).status).toBe(202);
    const refused = await send();
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect(refused.headers.get('access-control-expose-headers')).toBe('retry-after');
    expect(await errorCode(refused)).toBe('rate_limited');
    expect(memory.events).toHaveLength(3);

    vi.setSystemTime(NOON + 60_000);
    expect((await send()).status).toBe(202);
  });

  it('counts every event of a batch', async () => {
    const { send } = limited();
    expect((await send(3)).status).toBe(202);
    expect((await send()).status).toBe(429);
  });

  it('limits each key on its own', async () => {
    const { send } = limited();
    const other = await createKey(memory.storage, {
      type: 'ingest',
      name: 'android',
      projectIds: [projectId],
    });
    await send(3);
    expect((await send()).status).toBe(429);
    expect((await send(1, other.key)).status).toBe(202);
  });

  it('does not touch the database for a flood on a known key', async () => {
    const { send } = limited();
    const findKey = vi.spyOn(memory.storage, 'findKeyByHash');
    const addDropped = vi.spyOn(memory.storage, 'addDropped');
    for (let i = 0; i < 50; i++) await send();
    expect(findKey).toHaveBeenCalledTimes(1);
    expect(addDropped).toHaveBeenCalledTimes(1);

    // The drops since the first save are added to the next one.
    vi.setSystemTime(NOON + 10_000);
    await send();
    expect(memory.usage.dropped).toBe(48);
  });

  it('keeps accepting when the limiter itself fails', async () => {
    const rateLimiter: RateLimiter = { take: () => Promise.reject(new Error('limiter down')) };
    expect((await start({ rateLimiter }).send()).status).toBe(202);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe('daily quota', () => {
  it('drops and counts events over the quota, then refuses until midnight UTC', async () => {
    const { app, send } = start({ limits: { maxEventsPerDay: 2 } });
    // Accepted before the quota is known to be used up; the third event is not stored.
    expect((await send(3)).status).toBe(202);
    expect(memory.events).toHaveLength(2);

    const refused = await send();
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe(String(12 * 60 * 60));
    expect(await errorCode(refused)).toBe('quota_exceeded');

    const usage = await app.fetch(
      new Request(`${BASE}/projects/${projectId}/usage`, {
        headers: { authorization: `Bearer ${readKey}` },
      }),
    );
    expect(await usage.json()).toEqual({
      date: '2026-01-01',
      stored: 2,
      repeated: 0,
      dropped: 1,
      sampled: 0,
      maxEventsPerDay: 2,
    });

    vi.setSystemTime(NOON + 12 * 60 * 60 * 1000);
    memory.usage.stored = 0;
    expect((await send()).status).toBe(202);
    expect(memory.events).toHaveLength(3);
  });
});

describe('key cache', () => {
  it('stops accepting a revoked ingest key within a minute, and a read key at once', async () => {
    const { app, send } = start();
    const read = async () =>
      (
        await app.fetch(
          new Request(`${BASE}/projects`, { headers: { authorization: `Bearer ${readKey}` } }),
        )
      ).status;
    expect([(await send()).status, await read()]).toEqual([202, 200]);

    const { findKeyByHash } = memory.storage;
    memory.storage.findKeyByHash = async (hash) => {
      const record = await findKeyByHash(hash);
      return record && { ...record, revokedAt: NOON };
    };
    expect([(await send()).status, await read()]).toEqual([202, 401]);
    vi.setSystemTime(NOON + 60_000);
    expect((await send()).status).toBe(401);
  });
});

describe('retention', () => {
  const DAY = 86_400_000;

  it('deletes in batches until nothing old is left', async () => {
    const deleteExpired = vi
      .spyOn(memory.storage, 'deleteExpired')
      .mockResolvedValueOnce({ events: 1000, issues: 4 })
      .mockResolvedValueOnce({ events: 20, issues: 0 });
    const { app } = start({ retention: { eventDays: 7, issueDays: 14 } });
    expect(await app.runMaintenance()).toEqual({ events: 1020, issues: 4, complete: true });
    expect(deleteExpired).toHaveBeenCalledTimes(2);
    expect(deleteExpired).toHaveBeenCalledWith({
      now: NOON,
      eventsBefore: NOON - 7 * DAY,
      issuesBefore: NOON - 14 * DAY,
      limit: 1000,
    });
  });

  it('leaves the rest of a large backlog to the next run', async () => {
    vi.spyOn(memory.storage, 'deleteExpired').mockResolvedValue({ events: 1000, issues: 0 });
    expect(await start().app.runMaintenance()).toMatchObject({ events: 40_000, complete: false });
  });

  describe('a full database', () => {
    const limits = (whenFull?: 'delete-oldest' | 'refuse') => ({
      maxDatabaseBytes: 1000,
      ...(whenFull && { whenFull }),
    });
    /** A database whose size falls by `freed` bytes each time events are deleted. */
    function sized(bytes: number, freed: number) {
      let size = bytes;
      memory.storage.getDatabaseSize = async () => size;
      return vi.fn(async (_limit: number) => {
        size -= freed;
        return { events: 10, bytes: size };
      });
    }

    it('has the oldest events deleted until there is room', async () => {
      const deleteOldest = sized(1000, 60);
      memory.storage.deleteOldestEvents = deleteOldest;
      const { app } = start({ limits: limits('delete-oldest') });
      expect(await app.runMaintenance()).toMatchObject({ events: 20, forSpace: 20 });
      expect(deleteOldest).toHaveBeenCalledTimes(2);
    });

    it('stops when deleting frees nothing', async () => {
      const deleteOldest = sized(1000, 0);
      memory.storage.deleteOldestEvents = deleteOldest;
      await start({ limits: limits('delete-oldest') }).app.runMaintenance();
      expect(deleteOldest).toHaveBeenCalledTimes(1);
    });

    it('leaves a large excess to the next run', async () => {
      memory.storage.deleteOldestEvents = sized(100_000, 1);
      const { app } = start({ limits: limits('delete-oldest') });
      // Forty queries in all, one of which found nothing expired.
      expect(await app.runMaintenance()).toMatchObject({ forSpace: 390, complete: false });
    });

    it.each([undefined, 'refuse'] as const)('deletes nothing early with %s', async (whenFull) => {
      const deleteOldest = sized(1000, 60);
      memory.storage.deleteOldestEvents = deleteOldest;
      await start({ limits: limits(whenFull) }).app.runMaintenance();
      expect(deleteOldest).not.toHaveBeenCalled();
    });

    it('refuses new events only with refuse, from 90%, until there is room', async () => {
      let size = 899;
      memory.storage.getDatabaseSize = async () => size;
      const { send } = start({ limits: limits('refuse') });
      expect((await send()).status).toBe(202);

      size = 900;
      // The size is read once a minute.
      expect((await send()).status).toBe(202);
      vi.setSystemTime(NOON + 60_000);
      const refused = await send();
      expect(refused.status).toBe(429);
      expect(refused.headers.get('retry-after')).toBe('3600');
      expect(await errorCode(refused)).toBe('storage_full');
      expect(memory.events).toHaveLength(2);
      expect((await start({ limits: limits('delete-oldest') }).send()).status).toBe(202);

      size = 100;
      vi.setSystemTime(NOON + 120_000);
      expect((await send()).status).toBe(202);
    });
  });

  describe('limits of one project', () => {
    it('uses its daily limit instead of the install one', async () => {
      await memory.storage.setProjectLimits(projectId, { maxEventsPerDay: 2 });
      const { send } = start();
      for (let i = 0; i < 3; i++) await send();
      expect(await errorCode(await send())).toBe('quota_exceeded');
      expect(memory.events).toHaveLength(2);
    });

    it('stores only the sampled share, and tells the SDK all were accepted', async () => {
      await memory.storage.setProjectLimits(projectId, { samplePercent: 25 });
      const { app } = start();
      // The first eight characters of an ID decide: 0 to 99 after the remainder.
      const ids = ['00000000', '00000018', '00000019', '00000063'];
      const response = await app.fetch(
        new Request(`${BASE}/events`, {
          method: 'POST',
          headers: { 'x-bugtrail-key': key },
          body: JSON.stringify({
            events: ids.map((start) => ({
              eventId: `${start}-0000-4000-8000-000000000000`,
              timestamp: new Date().toISOString(),
              platform: 'web',
              error: { type: 'Error', message: 'boom' },
            })),
          }),
        }),
      );
      expect(response.status).toBe(202);
      expect(await response.json()).toEqual({ accepted: 4, rejected: [] });
      expect(memory.events.map((e) => e.id.slice(0, 8))).toEqual(['00000000', '00000018']);
      expect(memory.usage.sampled).toBe(2);
    });
  });

  it('accepts only the Android apps a key names', async () => {
    const { key: androidKey } = await createKey(memory.storage, {
      type: 'ingest',
      name: 'android',
      projectIds: [projectId],
      allowedApps: ['com.example.shop'],
    });
    const event = (app?: string) => ({
      eventId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      platform: 'android',
      error: { type: 'Error', message: 'boom' },
      ...(app && { context: { app } }),
    });
    const post = (events: unknown[]) =>
      start().app.fetch(
        new Request(`${BASE}/events`, {
          method: 'POST',
          headers: { 'x-bugtrail-key': androidKey },
          body: JSON.stringify({ events }),
        }),
      );

    const mixed = await post([event('com.example.shop'), event('com.other'), event()]);
    expect(mixed.status).toBe(202);
    expect(await mixed.json()).toMatchObject({
      accepted: 1,
      rejected: [{ index: 1 }, { index: 2 }],
    });
    expect((await post([event('com.other')])).status).toBe(400);
    expect(memory.events).toHaveLength(1);
    await expect(
      createKey(memory.storage, {
        type: 'ingest',
        name: 'x',
        projectIds: [projectId],
        allowedApps: ['shop'],
      }),
    ).rejects.toThrow('not a package name');
  });

  it('rejects settings that would delete issues before their events', () => {
    expect(() => start({ retention: { eventDays: 30, issueDays: 7 } })).toThrow('issueDays');
  });
});
