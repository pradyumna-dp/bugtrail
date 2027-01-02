import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type BugtrailConfig,
  createBugtrail,
  createKey,
  createProject,
  type EventJob,
} from '../src/index.js';
import { memoryStorage } from './memory-storage.js';

let memory: ReturnType<typeof memoryStorage>;
let projectId: string;
let key: string;
let queued: unknown[];
const onError = vi.fn();
const queue = {
  send: vi.fn(async (jobs: readonly EventJob[]) => {
    queued.push(...(JSON.parse(JSON.stringify(jobs)) as unknown[]));
  }),
};

beforeEach(async () => {
  onError.mockReset();
  queue.send.mockClear();
  queued = [];
  memory = memoryStorage();
  projectId = (await createProject(memory.storage, { name: 'Shop' })).id;
  const projectIds = [projectId];
  key = (await createKey(memory.storage, { type: 'ingest', name: 'web', projectIds })).key;
});

const newEvent = (message = 'boom', extra: object = {}) => ({
  eventId: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  platform: 'web',
  error: { type: 'Error', message },
  ...extra,
});

function start(config: Partial<BugtrailConfig> = {}) {
  const app = createBugtrail({ storage: memory.storage, queue, onError, ...config });
  const send = async (...events: object[]) => {
    const response = await app.fetch(
      new Request('https://errors.example.com/api/v1/events', {
        method: 'POST',
        headers: { 'x-bugtrail-key': key },
        body: JSON.stringify({ events }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const drain = async () => {
    for (const job of queued.splice(0)) await app.processJob(job);
  };
  return { app, send, drain };
}

describe('queueing', () => {
  it('queues scrubbed events and stores them when the queue is processed', async () => {
    const { send, drain } = start();
    expect(await send(newEvent('no user jane@example.com'))).toEqual({
      status: 202,
      body: { accepted: 1, rejected: [] },
    });
    expect(memory.events).toHaveLength(0);
    expect(JSON.stringify(queued)).toContain('no user [redacted]');
    expect(JSON.stringify(queued)).not.toContain('jane');

    await drain();
    expect(memory.events).toHaveLength(1);
  });

  it('processes inline when the queue refuses the events', async () => {
    queue.send.mockRejectedValueOnce(new Error('queue down'));
    expect((await start().send(newEvent())).status).toBe(202);
    expect(memory.events).toHaveLength(1);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('asks for the events again when the queue and the database are away', async () => {
    const { send } = start();
    const [first, second] = [newEvent(), newEvent()];
    queue.send.mockRejectedValue(new Error('queue down'));
    const record = vi.spyOn(memory.storage, 'recordEvent');
    record.mockRejectedValueOnce(new Error('db down'));
    expect(await send(first, second)).toMatchObject({
      status: 503,
      body: { error: { code: 'not_stored' } },
    });
    expect(memory.events).toHaveLength(1);

    expect((await send(first, second)).status).toBe(202);
    expect(memory.events).toHaveLength(2);
    queue.send.mockReset();
  });

  it('refuses one event that is too large, and keeps the others', async () => {
    const tags = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`t${i}`, 'é '.repeat(900)]),
    );
    const { send } = start();
    const { status, body } = await send(newEvent('big', { tags }), newEvent('small'));
    expect(status).toBe(202);
    expect(body).toMatchObject({ accepted: 1, rejected: [{ index: 0 }] });
    expect(queued).toHaveLength(1);
  });

  it('refuses an event that a team scrub rule fails on', async () => {
    const scrubRules = [
      () => {
        throw new Error('broken rule');
      },
    ];
    expect((await start({ scrubRules }).send(newEvent())).status).toBe(400);
    expect(queued).toHaveLength(0);
    expect(onError).toHaveBeenCalled();
  });
});

describe('processJob', () => {
  it('rejects while storage fails, then succeeds with the same job', async () => {
    const { app, send } = start();
    await send(newEvent());
    vi.spyOn(memory.storage, 'recordEvent').mockRejectedValueOnce(new Error('db down'));
    await expect(app.processJob(queued[0])).rejects.toThrow('db down');
    expect(onError).toHaveBeenCalledOnce();
    await app.processJob(queued[0]);
    await app.processJob(queued[0]);
    expect(memory.events).toHaveLength(1);
  });

  it.each([null, 'text', {}, { version: 2, projectId: 'p', receivedAt: 1, event: {} }])(
    'rejects something that is not a job: %j',
    async (job) => {
      await expect(start().app.processJob(job)).rejects.toThrow('not a Bugtrail job');
    },
  );

  it('stops accepting once the quota is used up, without failing the job', async () => {
    const { send, drain } = start({ limits: { maxEventsPerDay: 1 } });
    await send(newEvent(), newEvent());
    await drain();
    expect(memory.events).toHaveLength(1);
    expect(memory.usage.dropped).toBe(1);
    expect((await send(newEvent())).status).toBe(429);
    expect(queued).toHaveLength(0);
  });

  it('learns from storage that another process used up the quota', async () => {
    memory.usage.stored = 5;
    expect((await start({ limits: { maxEventsPerDay: 5 } }).send(newEvent())).status).toBe(429);
  });

  it('keeps accepting new errors while an error loop is over its own limit', async () => {
    const { send, drain } = start();
    vi.spyOn(memory.storage, 'recordEvent').mockResolvedValueOnce({
      result: 'over_repeat_quota',
      issue: null,
      isNew: false,
    });
    await send(newEvent());
    await drain();
    expect(memory.usage.dropped).toBe(1);
    expect((await send(newEvent('other'))).status).toBe(202);
  });
});

describe('repeats', () => {
  async function hashes(limits: BugtrailConfig['limits'], ...events: object[]) {
    const recordEvent = vi.spyOn(memory.storage, 'recordEvent');
    const { send, drain } = start({ limits });
    await send(...events);
    await drain();
    return recordEvent.mock.calls.map(([input]) => input.contentHash);
  }

  it('gives events the same hash when only the ID and time differ', async () => {
    const [a, b, c, d] = await hashes(
      {},
      newEvent('x', { timestamp: '2026-01-01T00:00:00Z' }),
      newEvent('x'),
      newEvent('y'),
      newEvent('x', { userId: 'u1' }),
    );
    expect(a).toBe(b);
    expect(new Set([a, c, d]).size).toBe(3);
  });

  it('can be turned off', async () => {
    expect(await hashes({ repeatWindowSeconds: 0 }, newEvent())).toEqual([null]);
  });
});

describe('a short database outage', () => {
  it('keeps queueing events for a key it knows, for up to an hour', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1, 12), toFake: ['Date'] });
    try {
      const { send } = start();
      expect((await send(newEvent())).status).toBe(202);
      const down = () => Promise.reject(new Error('db down'));
      memory.storage.findKeyByHash = down;
      memory.storage.getUsage = down;
      vi.advanceTimersByTime(59 * 60_000);
      expect((await send(newEvent())).status).toBe(202);
      expect(queued).toHaveLength(2);
      vi.advanceTimersByTime(2 * 60_000);
      expect((await send(newEvent())).status).toBe(500);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cannot vouch for a key it has not seen', async () => {
    memory.storage.findKeyByHash = () => Promise.reject(new Error('db down'));
    expect((await start().send(newEvent())).status).toBe(500);
  });
});
