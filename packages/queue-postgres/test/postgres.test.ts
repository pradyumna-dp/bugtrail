import type { EventJob } from 'bugtrail-core';
import { migrate } from 'bugtrail-storage-postgres';
import { runQueueAdapterTests } from 'bugtrail-testkit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { newDatabase, SERVER } from '../../storage-postgres/test/server.js';
import { type PostgresQueue, postgresQueue } from '../src/index.js';

const job = (message = 'boom'): EventJob => ({
  version: 1,
  projectId: 'p',
  receivedAt: 1,
  event: {
    eventId: crypto.randomUUID(),
    timestamp: '2026-01-01T00:00:00Z',
    platform: 'node',
    error: { type: 'Error', message },
  },
});

describe.runIf(SERVER)('on a real server', () => {
  let made: Awaited<ReturnType<typeof newDatabase>>;
  let queue: PostgresQueue;
  const received: unknown[] = [];
  beforeAll(async () => {
    made = await newDatabase();
    await migrate(made.db);
    queue = postgresQueue(made.db);
  });
  const left = async () =>
    (await made.pool.query('SELECT attempts, gave_up FROM bugtrail.queue_jobs ORDER BY id')).rows;
  const clear = () => made.pool.query('DELETE FROM bugtrail.queue_jobs');

  describe('the contract', () => {
    let stop: () => Promise<void>;
    beforeAll(() => {
      const consumer = queue.consume(async (one) => void received.push(one), { pollMs: 20 });
      stop = () => consumer.stop();
    });
    afterAll(() => stop());
    runQueueAdapterTests({
      name: 'Postgres',
      createQueue: () => ({
        queue: { send: (jobs) => queue.send(jobs) },
        received: () => received,
      }),
    });
  });

  it('keeps what Postgres cannot store as jsonb', async () => {
    await clear();
    const odd = job('nul \0 and half an emoji \ud83d');
    const seen: unknown[] = [];
    await queue.send([odd]);
    const consumer = queue.consume(async (one) => void seen.push(one), { pollMs: 20 });
    await vi.waitFor(() => expect(seen).toEqual([odd]));
    await consumer.stop();
    expect(await left()).toEqual([]);
  });

  it('gives each job to one of several servers', async () => {
    await clear();
    const jobs = Array.from({ length: 200 }, () => job());
    await queue.send(jobs);
    const seen: string[] = [];
    const servers = Array.from({ length: 4 }, () =>
      queue.consume(async (one) => void seen.push((one as EventJob).event.eventId), { pollMs: 20 }),
    );
    await vi.waitFor(() => expect(seen).toHaveLength(200), { timeout: 10_000 });
    await Promise.all(servers.map((server) => server.stop()));
    expect(new Set(seen).size).toBe(200);
  });

  it('tries a failed job again later, and puts it aside after many tries', async () => {
    await clear();
    await queue.send([job()]);
    const handle = vi.fn(async () => {
      throw new Error('database down');
    });
    const onError = vi.fn();
    const consumer = queue.consume(handle, { pollMs: 20, onError });
    await vi.waitFor(async () => {
      const { rows } = await made.pool.query(
        'SELECT due_at > extract(epoch FROM now()) * 1000 + 20000 AND due_at < extract(epoch FROM now()) * 1000 + 40000 AS later FROM bugtrail.queue_jobs',
      );
      expect(rows).toEqual([{ later: true }]);
    });
    expect(handle).toHaveBeenCalledTimes(1);
    await made.pool.query('UPDATE bugtrail.queue_jobs SET attempts = 29, due_at = 0');
    await vi.waitFor(async () => expect(await left()).toEqual([{ attempts: 30, gave_up: true }]));
    await vi.waitFor(() => expect(String(onError.mock.calls[0])).toContain('after 30 tries'));
    await consumer.stop();

    expect(await queue.retryGivenUp()).toBe(1);
    const again = queue.consume(async () => {}, { pollMs: 20 });
    await vi.waitFor(async () => expect(await left()).toEqual([]));
    await again.stop();
  });

  it('finishes what it started before it stops', async () => {
    await clear();
    await queue.send([job()]);
    let finished = false;
    const started = vi.fn();
    const consumer = queue.consume(
      async () => {
        started();
        await new Promise((resolve) => setTimeout(resolve, 200));
        finished = true;
      },
      { pollMs: 20 },
    );
    await vi.waitFor(() => expect(started).toHaveBeenCalled());
    await consumer.stop();
    expect(finished).toBe(true);
    expect(await left()).toEqual([]);
  });
});

it('carries on when the database was away', async () => {
  let calls = 0;
  const onError = vi.fn();
  const db = {
    rows: async () => {
      calls += 1;
      throw new Error('connection refused');
    },
  } as never;
  const consumer = postgresQueue(db).consume(async () => {}, { pollMs: 1, onError });
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  await consumer.stop();
  expect(calls).toBe(1);
});
