import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createBugtrail,
  createKey,
  createProject,
  type Project,
  routeStorage,
  type StorageAdapter,
} from 'bugtrail-core';
import { runStorageAdapterTests } from 'bugtrail-testkit';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { openSqliteFile, type SqliteFile } from '../src/file.js';
import { migrate, sqliteStorage } from '../src/index.js';
import { tursoDatabase } from '../src/turso.js';
import { startLibsqlServer } from './libsql-server.js';

const folder = mkdtempSync(join(tmpdir(), 'bugtrail-databases-'));
const closing: (() => void)[] = [];
afterAll(() => {
  for (const close of closing) close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function openFile(): SqliteFile {
  const db = openSqliteFile(join(folder, `${crypto.randomUUID()}.db`));
  closing.push(() => db.close());
  return db;
}
async function fileStorage() {
  const db = openFile();
  await migrate(db);
  return sqliteStorage(db);
}
async function serverStorage() {
  const server = await startLibsqlServer('made-up');
  closing.push(server.close);
  const db = tursoDatabase({ url: server.url, authToken: 'made-up' });
  await migrate(db);
  return sqliteStorage(db);
}

// Every second project is in the other database, and nobody who uses the storage can tell.
runStorageAdapterTests({
  name: 'two databases as one',
  async createStorage() {
    const extra = [{ name: 'shop', storage: await serverStorage() }];
    const routed = routeStorage(await fileStorage(), extra, (error) => {
      throw error;
    });
    const placed = new Set<string>();
    const changed: Partial<StorageAdapter> = {
      createProject(project: Project) {
        if (project.database || placed.size % 2 === 1) {
          placed.add(project.id);
          return routed.createProject(project);
        }
        placed.add(project.id);
        hidden.add(project.id);
        return routed.createProject({ ...project, database: 'shop' });
      },
      async listProjects(ids) {
        return (await routed.listProjects(ids)).map(({ database, ...project }) =>
          database && !hidden.has(project.id) ? { ...project, database } : project,
        );
      },
    };
    const hidden = new Set<string>();
    return new Proxy(routed, {
      get(target, method) {
        // The cleanup makes room in each database by itself, never in both as one.
        if (method === 'deleteOldestEvents') return undefined;
        return changed[method as keyof StorageAdapter] ?? Reflect.get(target, method);
      },
    });
  },
});

describe('a project with a database of its own', () => {
  async function start(options: { maxDatabaseBytes?: number; whenFull?: 'refuse' } = {}) {
    const main = await fileStorage();
    const shop = await fileStorage();
    const real = { ...shop };
    const onError = vi.fn();
    const config = { storage: main, databases: { shop: { storage: shop, ...options } }, onError };
    const bugtrail = createBugtrail(config);
    const owner = routeStorage(main, [{ name: 'shop', storage: shop }], onError);
    const projects = {
      near: await createProject(owner, { name: 'Blog' }),
      far: await createProject(owner, { name: 'Shop', database: 'shop' }),
    };
    const ids = [projects.near.id, projects.far.id];
    const read = await createKey(main, { type: 'read', name: 'read', projectIds: ids });
    const send = async (project: Project, message = 'boom') => {
      const { key } = await createKey(main, {
        type: 'ingest',
        name: 'web',
        projectIds: [project.id],
      });
      const event = {
        eventId: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        platform: 'web',
        error: { type: 'Error', message },
      };
      const request = new Request('https://errors.example.com/api/v1/events', {
        method: 'POST',
        headers: { 'x-bugtrail-key': key },
        body: JSON.stringify({ events: [event] }),
      });
      return (await bugtrail.fetch(request)).status;
    };
    const get = async (path: string) => {
      const response = await bugtrail.fetch(
        new Request(`https://errors.example.com/${path}`, {
          headers: { authorization: `Bearer ${read.key}` },
        }),
      );
      // biome-ignore lint/suspicious/noExplicitAny: the answers of several routes
      return { status: response.status, body: (await response.json()) as any };
    };
    /** As if the server of that database were switched off, or on again. */
    const turn = (state: 'off' | 'on') => {
      for (const name of Object.keys(real) as (keyof StorageAdapter)[]) {
        const broken = async () => {
          throw new Error('connect ECONNREFUSED 10.0.0.5:5432');
        };
        Object.assign(shop, { [name]: state === 'off' ? broken : real[name] });
      }
    };
    return { bugtrail, config, get, main, onError, owner, projects, send, shop, turn };
  }

  it('keeps its errors there, and only there', async () => {
    const { get, main, projects, send, shop } = await start();
    expect([await send(projects.far), await send(projects.near)]).toEqual([202, 202]);
    const page = { limit: 10 };
    const [inShop] = (await shop.listIssues(projects.far.id, page)).items;
    expect(inShop?.message).toBe('boom');
    expect((await main.listIssues(projects.far.id, page)).items).toEqual([]);
    expect((await shop.listIssues(projects.near.id, page)).items).toEqual([]);

    // Everything that the dashboard asks for, with only the ID of the issue.
    for (const path of ['', '/events', '/stats?days=7', '/history']) {
      expect((await get(`api/v1/issues/${inShop?.id}${path}`)).status).toBe(200);
    }
    const { body } = await get('api/v1/projects');
    expect(body.items).toMatchObject([
      { name: 'Blog', activeIssues: 1, eventsToday: 1, isUnavailable: false },
      { name: 'Shop', activeIssues: 1, eventsToday: 1, isUnavailable: false, database: 'shop' },
    ]);
    // Only someone who can create a project gets to see the choices.
    expect(body.databases).toBeUndefined();
  });

  it('does not take the other projects down with it', async () => {
    const { bugtrail, get, onError, projects, send, turn } = await start();
    await Promise.all([send(projects.far), send(projects.near)]);
    const issue = (await get(`api/v1/projects/${projects.far.id}/issues`)).body.items[0];
    turn('off');

    expect(await send(projects.near, 'another one')).toBe(202);
    expect((await get(`api/v1/projects/${projects.near.id}/issues`)).body.items).toHaveLength(2);
    const { body, status } = await get('api/v1/projects');
    expect(status).toBe(200);
    expect(body.items).toMatchObject([
      { name: 'Blog', activeIssues: 2 },
      { name: 'Shop', isUnavailable: true },
    ]);
    const health = await get('api/v1/health');
    expect(health.body.databases).toMatchObject([{ name: 'shop', works: false, bytes: null }]);
    expect(await get('healthz')).toEqual({
      status: 200,
      body: { status: 'ok', unavailableDatabases: 1 },
    });

    const answers = [
      await get(`api/v1/projects/${projects.far.id}/issues`),
      await get(`api/v1/issues/${issue.id}`),
      // Nobody can say whether this one exists.
      await get(`api/v1/issues/${'0'.repeat(32)}`),
    ];
    for (const { status, body } of answers) {
      expect([status, body.error.code]).toEqual([503, 'database_unavailable']);
    }
    // Where the database is must only be in the log.
    expect(JSON.stringify([answers, health, body])).not.toContain('10.0.0.5');
    expect(String(onError.mock.calls.flat().map((error) => error.cause))).toContain('10.0.0.5');

    const result = await bugtrail.runMaintenance();
    expect(result).toMatchObject({ complete: false, failed: ['shop'] });

    turn('on');
    expect(await send(projects.far, 'back again')).toBe(202);
    expect((await get(`api/v1/projects/${projects.far.id}/issues`)).body.items).toHaveLength(2);
    expect((await get('healthz')).body).toEqual({ status: 'ok' });
    expect(await bugtrail.runMaintenance()).not.toHaveProperty('failed');
    // The health page tells what was not stored in the meantime, if anything was.
    expect((await get('api/v1/health')).body.failures).toEqual([]);
  });

  it('is not replaced by an empty one when its database is gone from the settings', async () => {
    const { get, main, projects, send } = await start();
    await send(projects.far);
    const without = createBugtrail({ storage: main, onError: () => {} });
    const { key } = await createKey(main, {
      type: 'read',
      name: 'r',
      projectIds: [projects.far.id],
    });
    const response = await without.fetch(
      new Request(`https://errors.example.com/api/v1/projects/${projects.far.id}/issues`, {
        headers: { authorization: `Bearer ${key}` },
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('missing from the settings');
    const routed = routeStorage(main, [], () => {});
    await expect(routed.deleteProject(projects.far.id, 100)).rejects.toThrow('nothing was deleted');
    expect((await get(`api/v1/projects/${projects.far.id}/issues`)).body.items).toHaveLength(1);
  });

  it('fills up, is cleaned and deleted by itself', async () => {
    const { bugtrail, main, owner, projects, send, shop } = await start({
      maxDatabaseBytes: 1000,
      whenFull: 'refuse',
    });
    // Its own limit is tiny, so it is full from the start. The main one has room.
    expect([await send(projects.far), await send(projects.near)]).toEqual([429, 202]);

    await owner.setProjectLimits(projects.far.id, { eventDays: 1 });
    for (const storage of [main, shop]) {
      expect(await storage.getProjectLimits(projects.far.id)).toEqual({ eventDays: 1 });
    }
    const old = (project: Project) => ({
      issue: { id: project.id, fingerprint: 'f', type: 'E', message: 'old', culprit: null },
      event: {
        id: crypto.randomUUID(),
        projectId: project.id,
        occurredAt: Date.now() - 3 * 86_400_000,
        receivedAt: Date.now() - 3 * 86_400_000,
        payload: {
          eventId: 'e',
          timestamp: '2026-01-01T00:00:00Z',
          platform: 'web' as const,
          error: { type: 'E', message: 'old' },
        },
      },
      person: null,
      contentHash: null,
      repeatWindowMs: 0,
      maxEventsPerDay: 100,
    });
    await owner.recordEvent(old(projects.far));
    await owner.recordEvent(old(projects.near));
    // One day for the one, and 30 for the other.
    expect(await bugtrail.runMaintenance()).toMatchObject({ events: 1, complete: true });

    expect(await owner.deleteProject(projects.far.id, 100)).toBe(true);
    for (const storage of [main, shop]) {
      expect(await storage.listProjects([projects.far.id])).toEqual([]);
    }
    expect(await main.getIssue(projects.near.id)).not.toBeNull();
  });

  it('never shows an issue of a database that another install also uses', async () => {
    const { get, main, shop } = await start();
    const elsewhere = { id: 'theirs', name: 'Theirs', createdAt: 1 };
    await shop.createProject(elsewhere);
    // The same database, used by someone else's Bugtrail, and a key that names their project.
    await main.createProject({ ...elsewhere, name: 'Mine' });
    await shop.recordEvent({
      issue: { id: 'secret', fingerprint: 'f', type: 'E', message: 'secret', culprit: null },
      event: {
        id: crypto.randomUUID(),
        projectId: 'theirs',
        occurredAt: 1,
        receivedAt: 1,
        payload: {
          eventId: 'e',
          timestamp: '2026-01-01T00:00:00Z',
          platform: 'web',
          error: { type: 'E', message: 'secret' },
        },
      },
      person: null,
      contentHash: null,
      repeatWindowMs: 0,
      maxEventsPerDay: 100,
    });
    expect((await get('api/v1/issues/secret')).status).toBe(404);
  });

  it.each(['main', 'Shop', '1st', 'a-b', 'x'.repeat(31)])('refuses the name %s', async (name) => {
    const storage = await fileStorage();
    expect(() => createBugtrail({ storage, databases: { [name]: { storage } } })).toThrow(
      'Invalid Bugtrail config',
    );
  });
});
