import {
  createExecutionContext,
  createMessageBatch,
  getQueueResult,
  waitOnExecutionContext,
} from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { createKey, createProject } from 'bugtrail-core';
import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { expect, it, vi } from 'vitest';
import { createWorker, workersRateLimiter } from '../src/index.js';

const URL_BASE = 'https://errors.example.com';

it('ingests in the background and reads the issue back from D1', async () => {
  await migrate(env.DB);
  const storage = d1Storage(env.DB);
  const project = await createProject(storage, { name: 'Shop' });
  const projectIds = [project.id];
  const ingest = await createKey(storage, { type: 'ingest', name: 'web', projectIds });
  const reader = await createKey(storage, { type: 'read', name: 'ui', projectIds });

  const configure = vi.fn(({ DB }: typeof env) => ({ storage: d1Storage(DB) }));
  const worker = createWorker(configure);
  const context = createExecutionContext();
  await storage.setProjectLimits(project.id, { storeIp: true });
  const event = {
    eventId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    platform: 'web',
    error: { type: 'TypeError', message: 'boom' },
  };
  const response = await worker.fetch(
    new Request(`${URL_BASE}/api/v1/events`, {
      method: 'POST',
      headers: { 'x-bugtrail-key': ingest.key, 'cf-connecting-ip': '203.0.113.7' },
      body: JSON.stringify({ events: [event] }),
    }),
    env,
    context,
  );
  expect(response.status).toBe(202);
  await waitOnExecutionContext(context);

  const issues = await worker.fetch(
    new Request(`${URL_BASE}/api/v1/projects/${project.id}/issues`, {
      headers: { authorization: `Bearer ${reader.key}` },
    }),
    env,
    createExecutionContext(),
  );
  expect(await issues.json()).toMatchObject({ items: [{ type: 'TypeError', eventCount: 1 }] });
  expect(configure).toHaveBeenCalledOnce();
  expect((await storage.getEvent(event.eventId, 'all'))?.payload.ip).toBe('203.0.113.7');
});

it('limits a key with the Workers rate limiter', async () => {
  // The binding allows 2 a minute; the isolate would allow more.
  const limiter = workersRateLimiter(env.LIMITER, { eventsPerMinute: 100 });
  expect(await limiter.take('a', 1)).toBe(true);
  expect(await limiter.take('a', 1)).toBe(true);
  expect(await limiter.take('a', 1)).toBe(false);
  expect(await limiter.take('b', 2)).toBe(true);
  expect(await limiter.take('b', 1)).toBe(false);
});

it('stops a burst that Cloudflare has not counted yet', async () => {
  const limit = vi.fn(async () => ({ success: true }));
  const limiter = workersRateLimiter({ limit }, { eventsPerMinute: 5 });
  const results = await Promise.all(Array.from({ length: 20 }, () => limiter.take('a', 1)));
  expect(results.filter(Boolean)).toHaveLength(5);
  expect(limit).toHaveBeenCalledTimes(5);
  expect(await limiter.take('b', 1)).toBe(true);
});

it('deletes expired data on its schedule', async () => {
  await migrate(env.DB);
  const storage = d1Storage(env.DB);
  const { id: projectId } = await createProject(storage, { name: 'Old shop' });
  const occurredAt = Date.now() - 31 * 86_400_000;
  const eventId = crypto.randomUUID();
  const error = { type: 'Error', message: 'old' };
  await storage.recordEvent({
    contentHash: null,
    person: null,
    repeatWindowMs: 0,
    issue: { id: 'old-issue', fingerprint: 'old', culprit: null, ...error },
    event: {
      id: eventId,
      projectId,
      occurredAt,
      receivedAt: occurredAt,
      payload: { eventId, timestamp: new Date(occurredAt).toISOString(), platform: 'web', error },
    },
    maxEventsPerDay: 10,
  });

  const worker = createWorker(({ DB }: typeof env) => ({ storage: d1Storage(DB) }));
  await worker.scheduled({}, env, createExecutionContext());
  expect(await storage.getEvent(eventId, [projectId])).toBeNull();
  // Issues outlive their events, by default for 90 days.
  expect(await storage.getIssue('old-issue')).not.toBeNull();
});

it('refuses to run on a database without migrations', async () => {
  const onError = vi.fn();
  const worker = createWorker(({ EMPTY_DB }: typeof env) => ({
    storage: d1Storage(EMPTY_DB),
    onError,
  }));
  const request = new Request(`${URL_BASE}/healthz`);
  const response = await worker.fetch(request, env, createExecutionContext());
  expect(response.status).toBe(503);
  expect(await response.text()).toContain('missing migrations');
});

it('stores queued events, and retries only the ones that fail', async () => {
  await migrate(env.DB);
  const storage = d1Storage(env.DB);
  const { id: projectId } = await createProject(storage, { name: 'Queue shop' });
  const job = (message: string) => ({
    version: 1,
    projectId,
    receivedAt: Date.now(),
    event: {
      eventId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      platform: 'web',
      error: { type: 'QueueError', message },
    },
  });

  let databaseUp = false;
  const worker = createWorker(({ DB }: typeof env) => {
    const real = d1Storage(DB);
    return {
      storage: {
        ...real,
        recordEvent: (input) =>
          input.issue.message === 'unlucky' && !databaseUp
            ? Promise.reject(new Error('db down'))
            : real.recordEvent(input),
      },
      onError: () => {},
    };
  });
  const deliver = async (...deliveries: [id: string, body: unknown, attempts: number][]) => {
    const batch = createMessageBatch(
      'events',
      deliveries.map(([id, body, attempts]) => ({ id, body, attempts, timestamp: new Date() })),
    );
    const delays: number[] = [];
    // The test helper does not report delays, so they are noted on the way through.
    const messages = batch.messages.map((message) => ({
      body: message.body,
      attempts: message.attempts,
      ack: () => message.ack(),
      retry: (options: { delaySeconds: number }) => {
        delays.push(options.delaySeconds);
        message.retry(options);
      },
    }));
    await worker.queue({ messages }, env);
    return { ...(await getQueueResult(batch, createExecutionContext())), delays };
  };
  const counts = async () =>
    (await storage.listIssues(projectId, { limit: 10 })).items.map((i) => [
      i.message,
      i.eventCount,
    ]);

  const [first, unlucky, last] = [job('first'), job('unlucky'), job('last')];
  const failing = await deliver(
    ['1', first, 1],
    ['2', unlucky, 1],
    ['3', { nonsense: true }, 4],
    ['4', unlucky, 20],
    ['5', last, 1],
  );
  expect(failing.explicitAcks).toEqual(['1', '5']);
  expect(failing.retryMessages.map((message) => message.msgId)).toEqual(['2', '3', '4']);
  expect(failing.delays).toEqual([30, 240, 3600]);
  expect(Object.fromEntries(await counts())).toEqual({ first: 1, last: 1 });

  // The database recovers, and the queue delivers one finished event a second time.
  databaseUp = true;
  const recovered = await deliver(['2', unlucky, 2], ['1', first, 2]);
  expect(recovered.explicitAcks).toEqual(['2', '1']);
  expect(Object.fromEntries(await counts())).toEqual({ first: 1, last: 1, unlucky: 1 });
});
