import { createKey, createProject } from 'bugtrail-core';
import { describe, expect, it, vi } from 'vitest';
import { newDatabase, SERVER } from '../../storage-postgres/test/server.js';
import { settingsFrom, start } from '../src/index.js';
import { postgresPool } from '../src/postgres.js';

describe.runIf(SERVER)('with Postgres', () => {
  it('splits into servers that answer and servers that store', async () => {
    const { address, pool } = await newDatabase();
    const env = { BUGTRAIL_DATABASE_URL: address, PORT: '0' };
    const quiet = () => {};
    // Several start at once, as on Kubernetes.
    const servers = await Promise.all(
      ['ingest', 'ingest', 'worker'].map((role) =>
        start({ ...env, BUGTRAIL_ROLE: role, BUGTRAIL_MIGRATE: 'true' }, quiet),
      ),
    );
    const [first, second, worker] = servers.map(({ url }) => url);
    const settings = await settingsFrom(env);
    const { storage } = settings.config;
    const { id } = await createProject(storage, { name: 'Shop' });
    const { key } = await createKey(storage, { type: 'ingest', name: 'web', projectIds: [id] });

    const send = (url = '') =>
      fetch(`${url}/api/v1/events`, {
        method: 'POST',
        headers: { 'x-bugtrail-key': key },
        body: JSON.stringify({
          events: [
            {
              eventId: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
              platform: 'node',
              error: { type: 'Error', message: 'boom' },
            },
          ],
        }),
      });
    const answers = await Promise.all([first, second, first, second].map(send));
    expect(answers.map(({ status }) => status)).toEqual([202, 202, 202, 202]);
    await vi.waitFor(
      async () =>
        expect((await storage.listIssues(id, { limit: 5 })).items).toMatchObject([
          { eventCount: 4 },
        ]),
      { timeout: 10_000 },
    );
    expect((await send(worker)).status).toBe(404);
    expect((await fetch(`${worker}/healthz`)).status).toBe(200);

    // Without a worker, events wait.
    await servers[2]?.close();
    expect((await send(first)).status).toBe(202);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM bugtrail.queue_jobs');
    expect(rows).toEqual([{ n: 1 }]);
    await Promise.all(servers.map((server) => server.close()));
    await settings.close();
  });
});

it('says what is wrong with an address, without the password', () => {
  expect(() => postgresPool(undefined)).toThrow('BUGTRAIL_DATABASE_URL is not the address');
  expect(() => postgresPool('me:secret@host')).toThrow(/^(?!.*secret).*is not the address/s);
});
