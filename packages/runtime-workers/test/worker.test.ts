import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { createKey, createProject } from 'bugtrail-core';
import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { expect, it, vi } from 'vitest';
import { createWorker } from '../src/index.js';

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
