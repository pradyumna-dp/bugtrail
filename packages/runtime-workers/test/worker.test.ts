import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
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
  const event = {
    eventId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    platform: 'web',
    error: { type: 'TypeError', message: 'boom' },
  };
  const response = await worker.fetch(
    new Request(`${URL_BASE}/api/v1/events`, {
      method: 'POST',
      headers: { 'x-bugtrail-key': ingest.key },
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
});

it('limits a key with the Workers rate limiter', async () => {
  const limiter = workersRateLimiter(env.LIMITER);
  expect(await limiter.take('a', 1)).toBe(true);
  expect(await limiter.take('a', 1)).toBe(true);
  expect(await limiter.take('a', 1)).toBe(false);
  expect(await limiter.take('b', 2)).toBe(true);
  expect(await limiter.take('b', 1)).toBe(false);
});

it('deletes expired data on its schedule', async () => {
  await migrate(env.DB);
  const storage = d1Storage(env.DB);
  const { id: projectId } = await createProject(storage, { name: 'Old shop' });
  const occurredAt = Date.now() - 31 * 86_400_000;
  const eventId = crypto.randomUUID();
  const error = { type: 'Error', message: 'old' };
  await storage.recordEvent({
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
  expect(await response.text()).toContain('Run migrate()');
});
