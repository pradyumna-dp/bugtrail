import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type Bugtrail,
  type BugtrailConfig,
  ConfigError,
  createBugtrail,
  createKey,
  createProject,
  type Project,
  SchemaOutdatedError,
} from '../src/index.js';
import { encodePart } from '../src/source-maps.js';
import { memoryStorage } from './memory-storage.js';

const ORIGIN = 'https://shop.example.com';
const BASE = 'https://errors.example.com';

let memory: ReturnType<typeof memoryStorage>;
let project: Project;
let ingestKey: string;
let readKey: string;
let bugtrail: Bugtrail;
const onError = vi.fn();

const create = (extra: Partial<BugtrailConfig> = {}) =>
  createBugtrail({ storage: memory.storage, onError, ...extra });

const newEvent = (message = 'boom') => ({
  eventId: crypto.randomUUID(),
  timestamp: '2026-01-01T00:00:00.000Z',
  platform: 'web',
  error: { type: 'Error', message },
});

function send(body: unknown, options: { key?: string; origin?: string; app?: Bugtrail } = {}) {
  const { key = ingestKey, origin = ORIGIN, app = bugtrail } = options;
  return app.fetch(
    new Request(`${BASE}/api/v1/events`, {
      method: 'POST',
      headers: { 'x-bugtrail-key': key, origin },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

const get = (path: string, key = readKey) =>
  bugtrail.fetch(new Request(BASE + path, { headers: { authorization: `Bearer ${key}` } }));

const errorCode = async (response: Response) =>
  ((await response.json()) as { error: { code: string } }).error.code;

beforeEach(async () => {
  onError.mockReset();
  memory = memoryStorage();
  project = await createProject(memory.storage, { name: 'Shop' });
  const projectIds = [project.id];
  ingestKey = (
    await createKey(memory.storage, {
      type: 'ingest',
      name: 'web',
      projectIds,
      allowedOrigins: [ORIGIN],
    })
  ).key;
  readKey = (await createKey(memory.storage, { type: 'read', name: 'ui', projectIds })).key;
  bugtrail = create();
});

describe('ingest', () => {
  it('accepts, scrubs and stores an event', async () => {
    const response = await send({ events: [newEvent('no user jane@example.com')] });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ accepted: 1, rejected: [] });
    expect(memory.events[0]?.payload.error.message).toBe('no user [redacted]');
    expect([...memory.issues.values()][0]?.message).toBe('no user [redacted]');
  });

  it('groups by the source, and keeps an event it cannot translate', async () => {
    const data = await encodePart([
      { line: 1, column: 0, source: { file: '/src/a.ts', line: 7, column: 0, function: 'pay' } },
    ]);
    const built = (name: string) => ({
      ...newEvent(),
      release: '1.0.0',
      error: {
        type: 'Error',
        message: 'boom',
        frames: [{ function: name, file: `${ORIGIN}/${name}.js`, line: 1, column: 5 }],
      },
    });
    memory.storage.findSourceMapParts = async ({ positions }) => positions.map(() => data);
    await send({ events: [built('aa')] });
    await send({ events: [built('zz')] });
    expect([...memory.issues.values()]).toMatchObject([{ culprit: 'pay (a.ts)', eventCount: 2 }]);

    const failure = new Error('database error');
    memory.storage.findSourceMapParts = () => Promise.reject(failure);
    await send({ events: [built('bb')] });
    expect(memory.events.at(-1)?.payload.error.frames?.[0]).toMatchObject({ function: 'bb' });
    memory.storage.findSourceMapParts = async ({ positions }) => positions.map(() => 'broken');
    await send({ events: [built('cc')] });
    expect(memory.events.at(-1)?.payload.error.frames?.[0]).toMatchObject({ function: 'cc' });
    expect(onError).toHaveBeenCalledWith(failure);
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('responds before processing finishes when the runtime has waitUntil', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { recordEvent } = memory.storage;
    memory.storage.recordEvent = async (input) => {
      await gate;
      return recordEvent(input);
    };
    const background: Promise<unknown>[] = [];
    const response = await bugtrail.fetch(
      new Request(`${BASE}/api/v1/events`, {
        method: 'POST',
        headers: { 'x-bugtrail-key': ingestKey, origin: ORIGIN },
        body: JSON.stringify({ events: [newEvent()] }),
      }),
      { waitUntil: (promise) => void background.push(promise) },
    );
    expect(response.status).toBe(202);
    expect(memory.events).toHaveLength(0);
    release();
    await Promise.all(background);
    expect(memory.events).toHaveLength(1);
  });

  it('keeps the good events of a mixed batch', async () => {
    const response = await send({ events: [newEvent(), { platform: 'web' }] });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ accepted: 1, rejected: [{ index: 1 }] });
    expect(memory.events).toHaveLength(1);
  });

  it('never dates an event after it arrived', async () => {
    await send({ events: [{ ...newEvent(), timestamp: '2999-01-01T00:00:00Z' }] });
    expect(memory.events[0]?.occurredAt).toBe(memory.events[0]?.receivedAt);
  });

  it('goes on after one event fails to process', async () => {
    const { recordEvent } = memory.storage;
    memory.storage.recordEvent = vi.fn(recordEvent).mockRejectedValueOnce(new Error('db down'));
    expect((await send({ events: [newEvent(), newEvent()] })).status).toBe(202);
    expect(memory.events).toHaveLength(1);
    expect(onError).toHaveBeenCalledOnce();
  });

  it.each([
    ['not JSON', '{', 400, 'invalid_json'],
    ['no events', { events: [] }, 400, 'invalid_batch'],
    ['a different shape', [1], 400, 'invalid_batch'],
  ])('rejects %s', async (_, body, status, code) => {
    const response = await send(body);
    expect(response.status).toBe(status);
    expect(await errorCode(response)).toBe(code);
  });

  it('enforces body and batch limits', async () => {
    const app = create({ limits: { maxBodyBytes: 1000, maxEventsPerBatch: 2 } });
    expect((await send({ events: [newEvent('x'.repeat(1000))] }, { app })).status).toBe(413);
    const small = { eventId: 'x' };
    expect((await send({ events: [small, small, small] }, { app })).status).toBe(413);
  });

  it('enforces the body limit without a Content-Length', async () => {
    const app = create({ limits: { maxBodyBytes: 1000 } });
    const chunk = new Uint8Array(600);
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.close();
      },
    });
    const init = {
      method: 'POST',
      body,
      duplex: 'half',
      headers: { 'x-bugtrail-key': ingestKey, origin: ORIGIN },
    };
    expect((await app.fetch(new Request(`${BASE}/api/v1/events`, init))).status).toBe(413);
  });

  it('answers a CORS preflight and lets the page read errors', async () => {
    const preflight = await bugtrail.fetch(
      new Request(`${BASE}/api/v1/events`, { method: 'OPTIONS', headers: { origin: ORIGIN } }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toContain('x-bugtrail-key');
    const denied = await send({ events: [newEvent()] }, { key: 'nope' });
    expect(denied.headers.get('access-control-allow-origin')).toBe('*');
  });
});

describe('keys', () => {
  it.each([
    ['an unknown key', () => 'bt_ingest_unknown'],
    ['an empty key', () => ''],
    ['a read key', () => readKey],
  ])('refuses to ingest with %s', async (_, key) => {
    expect((await send({ events: [newEvent()] }, { key: key() })).status).toBe(401);
    expect(memory.events).toHaveLength(0);
  });

  it('refuses an ingest key from another origin', async () => {
    const response = await send({ events: [newEvent()] }, { origin: 'https://evil.example' });
    expect(response.status).toBe(403);
    expect(memory.events).toHaveLength(0);
  });

  it('refuses to read with an ingest key', async () => {
    expect((await get('/api/v1/projects', ingestKey)).status).toBe(401);
  });

  it.each(['revokedAt', 'expiresAt'] as const)(
    'refuses a key once %s has passed',
    async (field) => {
      for (const key of memory.keys) key[field] = Date.now() - 1;
      expect((await send({ events: [newEvent()] })).status).toBe(401);
      expect((await get('/api/v1/projects')).status).toBe(401);
    },
  );

  it('stores only the hash of a read key, but can show an ingest key again', () => {
    expect(JSON.stringify(memory.keys)).not.toContain(readKey);
    const find = (type: string) => memory.keys.find((key) => key.type === type);
    expect(find('ingest')?.publicKey).toBe(ingestKey);
    expect(find('read')?.publicKey).toBeNull();
  });

  it('checks new keys', async () => {
    const base = { type: 'ingest', name: 'x', projectIds: [project.id] } as const;
    const make = (extra: object) =>
      createKey(memory.storage, { ...base, projectIds: [project.id], ...extra });
    await expect(make({ projectIds: ['a', 'b'] })).rejects.toThrow('exactly one');
    await expect(make({ projectIds: [] })).rejects.toThrow('at least one');
    await expect(make({ allowedOrigins: [`${ORIGIN}/`] })).rejects.toThrow('not an origin');
  });
});

describe('read', () => {
  it('returns projects, issues and events', async () => {
    const event = newEvent();
    await send({ events: [event] });
    const list = async (path: string) =>
      ((await (await get(path)).json()) as { items: { id: string }[] }).items;

    expect(await list('/api/v1/projects')).toMatchObject([{ id: project.id, name: 'Shop' }]);
    const [issue] = await list(`/api/v1/projects/${project.id}/issues`);
    expect(issue).toMatchObject({ type: 'Error', firstSeen: event.timestamp, eventCount: 1 });
    const { trend: _trend, ...sameIssue } = issue as { id: string; trend?: number[] };
    expect(await (await get(`/api/v1/issues/${issue?.id}`)).json()).toMatchObject(sameIssue);
    const [occurrence] = await list(`/api/v1/issues/${issue?.id}/events`);
    expect(occurrence).toMatchObject({ id: event.eventId, issueId: issue?.id, platform: 'web' });
    expect(await (await get(`/api/v1/events/${event.eventId}`)).json()).toEqual(occurrence);
  });

  it('hides other projects', async () => {
    const event = newEvent();
    await send({ events: [event] });
    const issueId = [...memory.issues.keys()][0];
    const other = await createProject(memory.storage, { name: 'Other' });
    const outsider = await createKey(memory.storage, {
      type: 'read',
      name: 'other',
      projectIds: [other.id],
    });
    for (const path of [
      `projects/${project.id}/issues`,
      `issues/${issueId}`,
      `issues/${issueId}/events`,
      `events/${event.eventId}`,
    ]) {
      expect((await get(`/api/v1/${path}`, outsider.key)).status, path).toBe(404);
    }
  });

  it.each(['limit=0', 'limit=101', 'limit=x', 'cursor=x', 'cursor='])(
    'rejects ?%s',
    async (query) => {
      expect((await get(`/api/v1/projects/${project.id}/issues?${query}`)).status).toBe(400);
    },
  );
});

describe('handler', () => {
  it('works under a base path only', async () => {
    const app = create({ basePath: '/bugtrail' });
    const status = async (path: string) => (await app.fetch(new Request(BASE + path))).status;
    expect(await status('/bugtrail/healthz')).toBe(200);
    expect(await status('/healthz')).toBe(404);
    expect(await status('/bugtrailer/healthz')).toBe(404);
  });

  it('says on /healthz that the database is away', async () => {
    memory.storage.checkSchema = async () => {
      throw new Error('connect ECONNREFUSED 10.0.0.1');
    };
    const response = await create().fetch(new Request('https://errors.example.com/healthz'));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('10.0.0.1');
  });

  it('refuses to run on an outdated schema, then recovers', async () => {
    const { checkSchema } = memory.storage;
    memory.storage.checkSchema = async () => {
      throw new SchemaOutdatedError('Run migrate()');
    };
    const response = await send({ events: [newEvent()] });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: { code: 'schema_outdated', message: 'Run migrate()' },
    });
    memory.storage.checkSchema = checkSchema;
    expect((await send({ events: [newEvent()] })).status).toBe(202);
  });

  it('hides internal errors but reports them', async () => {
    memory.storage.findKeyByHash = async () => {
      throw new Error('secret detail');
    };
    const response = await get('/api/v1/projects');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('secret detail');
    expect(onError).toHaveBeenCalledOnce();
  });

  it.each([
    ['GET', '/api/v1/events', 405],
    ['DELETE', '/api/v1/projects', 405],
    ['GET', '/api/v1/nothing', 404],
    ['GET', '/', 404],
  ])('answers %s %s with %i', async (method, path, status) => {
    expect((await bugtrail.fetch(new Request(BASE + path, { method }))).status).toBe(status);
  });

  it('explains every config problem', () => {
    const bad = { storage: {}, basePath: 'x/', limit: 1 } as unknown as BugtrailConfig;
    expect(() => createBugtrail(bad)).toThrow(ConfigError);
    expect(() => createBugtrail(bad)).toThrow(/storage: must be a storage adapter[\s\S]*basePath/);
  });
});
