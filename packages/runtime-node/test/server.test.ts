import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBugtrail, createKey, createProject, inviteUser, routeStorage } from 'bugtrail-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type BugtrailServer,
  loadInterface,
  openDatabase,
  parseAddress,
  settingsFrom,
  start,
  toNodeHandler,
} from '../src/index.js';

let folder: string;
const ends: (() => Promise<unknown>)[] = [];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'bugtrail-server-'));
});
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const sqlite = (name = 'main') => `sqlite:${join(folder, `${name}.db`).replaceAll('\\', '/')}`;
const quiet = () => {};

async function running(env: Record<string, string> = {}): Promise<BugtrailServer> {
  const server = await start(
    { BUGTRAIL_DATABASE_URL: sqlite(), BUGTRAIL_MIGRATE: 'true', PORT: '0', ...env },
    quiet,
  );
  ends.push(() => server.close());
  return server;
}

async function newProject(database?: string) {
  const all = await settingsFrom({
    BUGTRAIL_DATABASE_URL: sqlite(),
    ...(database && { [`BUGTRAIL_DATABASE_URL_${database.toUpperCase()}`]: sqlite(database) }),
  });
  const [main, ...others] = all.databases;
  if (!main) throw new Error('No database');
  const extra = others.map(({ name, storage }) => ({ name: name ?? '', storage }));
  const storage = routeStorage(main.storage, extra, () => {});
  const { id } = await createProject(storage, { name: 'Shop', database });
  const projectIds = [id];
  const ingest = await createKey(storage, { type: 'ingest', name: 'web', projectIds });
  const read = await createKey(storage, { type: 'read', name: 'read', projectIds });
  await all.close();
  return { id, ingest: ingest.key, read: read.key };
}

const event = (message = 'boom') => ({
  eventId: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  platform: 'web',
  error: { type: 'TypeError', message },
});
const sendTo = (url: string, key: string, body: unknown, headers = {}) =>
  fetch(`${url}/api/v1/events`, {
    method: 'POST',
    headers: { 'x-bugtrail-key': key, ...headers },
    body: JSON.stringify(body),
  });
const issuesOf = async (url: string, project: { id: string; read: string }) => {
  const response = await fetch(`${url}/api/v1/projects/${project.id}/issues`, {
    headers: { authorization: `Bearer ${project.read}` },
  });
  return ((await response.json()) as { items: { message: string; eventCount: number }[] }).items;
};

describe('a server of its own', () => {
  it('stores an error and gives it back, with the dashboard next to it', async () => {
    const { url } = await running();
    const project = await newProject();
    expect((await sendTo(url, project.ingest, { events: [event("it's 🐛")] })).status).toBe(202);
    await vi.waitFor(async () =>
      expect(await issuesOf(url, project)).toMatchObject([{ message: "it's 🐛", eventCount: 1 }]),
    );

    const page = await fetch(url);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'self'");
    const html = await page.text();
    const script = /src="\.\/(assets\/[^"]+\.js)"/.exec(html)?.[1];
    const asset = await fetch(`${url}/${script}`);
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect(asset.headers.get('content-encoding')).toBe('gzip');
    expect((await asset.text()).length).toBeGreaterThan(10_000);
    const again = await fetch(`${url}/${script}`, {
      headers: { 'if-none-match': asset.headers.get('etag') ?? '' },
    });
    expect(again.status).toBe(304);

    expect(await (await fetch(`${url}/healthz`)).json()).toEqual({ status: 'ok' });
    expect(await (await fetch(`${url}/livez`)).text()).toBe('ok');
    expect((await fetch(`${url}/nothing`)).status).toBe(404);
  });

  it('keeps the errors of a project in a database of its own', async () => {
    const { url } = await running({ BUGTRAIL_DATABASE_URL_FAR: sqlite('far') });
    const project = await newProject('far');
    await sendTo(url, project.ingest, { events: [event()] });
    await vi.waitFor(async () => expect(await issuesOf(url, project)).toHaveLength(1));
    const far = await openDatabase(parseAddress(sqlite('far'), 'x'));
    expect((await far.storage.listIssues(project.id, { limit: 5 })).items).toHaveLength(1);
    await far.close();
  });

  it('answers a body that is too large, and serves the next request', async () => {
    const { url } = await running();
    const project = await newProject();
    const response = await sendTo(url, project.ingest, { events: ['x'.repeat(3_000_000)] });
    expect(await response.json()).toMatchObject({ error: { code: 'too_large' } });
    // Without a length, it only notices while reading.
    const status = await new Promise((resolve, reject) => {
      const outgoing = httpRequest(
        `${url}/api/v1/events`,
        { method: 'POST', headers: { 'x-bugtrail-key': project.ingest } },
        (answer) => {
          answer.resume();
          resolve(answer.statusCode);
          outgoing.destroy();
        },
      );
      outgoing.on('error', reject);
      outgoing.write('x'.repeat(400_000));
    });
    expect(status).toBe(413);
    expect((await sendTo(url, project.ingest, { events: [event()] })).status).toBe(202);
  });

  it('lets a person log in, and refuses a change from another website', async () => {
    const { url } = await running();
    const settings = await settingsFrom({ BUGTRAIL_DATABASE_URL: sqlite() });
    const { token } = await inviteUser(settings.config.storage, {
      email: 'me@example.com',
      isOwner: true,
    });
    await settings.close();
    const accept = (origin: string) =>
      fetch(`${url}/api/v1/auth/invitations/${token}`, { headers: { origin } });
    expect((await accept(url)).status).not.toBe(500);
    const created = await fetch(`${url}/api/v1/projects`, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(created.status).toBe(401);
  });

  it('survives nonsense', async () => {
    const { url } = await running();
    const { port } = new URL(url);
    for (const text of [
      'GET //evil.example/api HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n',
      'GET / HTTP/1.1\r\nHost: a b%%\r\nConnection: close\r\n\r\n',
      'TRACE / HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n',
      'GET /../../package.json HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n',
      'GET * HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n',
    ]) {
      const answer = await new Promise<string>((resolve) => {
        let received = '';
        const socket = connect(Number(port), '127.0.0.1', () => socket.write(text));
        socket.on('data', (chunk) => {
          received += chunk;
        });
        socket.on('close', () => resolve(received));
      });
      expect(answer).toMatch(/^HTTP\/1\.1 4\d\d /);
    }
    expect((await fetch(`${url}/healthz`)).status).toBe(200);
  });

  it('says what is wrong with the settings, without the password', async () => {
    const started = (env: Record<string, string>) => start({ PORT: '0', ...env }, quiet);
    await expect(started({})).rejects.toThrow('Set BUGTRAIL_DATABASE_URL');
    const wrong = started({ BUGTRAIL_DATABASE_URL: 'postgres://me:se#cret@host/db' });
    await expect(wrong).rejects.toThrow('is not the address of a database');
    await expect(wrong).rejects.not.toThrow('cret@');
    await expect(
      started({ BUGTRAIL_DATABASE_URL: sqlite(), BUGTRAIL_EVENT_DAYS: 'many' }),
    ).rejects.toThrow('BUGTRAIL_EVENT_DAYS has to be a whole number');
    await expect(
      started({ BUGTRAIL_DATABASE_URL: sqlite(), BUGTRAIL_QUEUE: 'postgres' }),
    ).rejects.toThrow('needs Postgres');
    const queued = started({ BUGTRAIL_DATABASE_URL: sqlite(), BUGTRAIL_QUEUE: 'redis//me:secret' });
    await expect(queued).rejects.toThrow('has to be postgres, none, or the address of Redis');
    await expect(
      started({
        BUGTRAIL_DATABASE_URL: sqlite(),
        BUGTRAIL_QUEUE: 'https://sqs.eu-west-1.amazonaws.com/1/events',
      }),
    ).rejects.toThrow('npm install bugtrail-queue-sqs @aws-sdk/client-sqs');
    await expect(started({ BUGTRAIL_DATABASE_URL: sqlite() })).rejects.toThrow(
      'missing migrations',
    );
    await expect(
      started({
        BUGTRAIL_DATABASE_URL: sqlite(),
        BUGTRAIL_MIGRATE: 'true',
        BUGTRAIL_ROLE: 'worker',
      }),
    ).rejects.toThrow('needs a queue');
  });

  it('takes more settings from a file', async () => {
    writeFileSync(
      join(folder, 'bugtrail.config.mjs'),
      'export default (config) => ({ ...config, limits: { ...config.limits, maxEventsPerBatch: 1 } });',
    );
    const { url } = await running({ BUGTRAIL_CONFIG: join(folder, 'bugtrail.config.mjs') });
    const project = await newProject();
    const response = await sendTo(url, project.ingest, { events: [event(), event()] });
    expect(response.status).toBe(413);
  });
});

describe('inside another app', () => {
  async function app(options: Parameters<typeof toNodeHandler>[1] = {}, basePath = '/bugtrail') {
    const database = await openDatabase(parseAddress(sqlite(), 'x'));
    await database.migrate();
    const project = await newProject();
    await database.storage.setProjectLimits?.(project.id, { storeIp: true } as never);
    const handle = toNodeHandler(createBugtrail({ storage: database.storage, basePath }), options);
    const server = createServer((request, response) => void handle(request, response));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    ends.push(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await database.close();
    });
    const url = `http://localhost:${(server.address() as AddressInfo).port}`;
    return { url, project, database };
  }

  it('works on a path, with the dashboard', async () => {
    const { url, project } = await app({
      ui: loadInterface({ basePath: '/bugtrail' }),
      storeBeforeAnswer: true,
    });
    const sent = await sendTo(`${url}/bugtrail`, project.ingest, { events: [event()] });
    expect(sent.status).toBe(202);
    // Stored by the time of the answer.
    expect(await issuesOf(`${url}/bugtrail`, project)).toHaveLength(1);
    const page = await fetch(`${url}/bugtrail`);
    expect(page.url).toBe(`${url}/bugtrail/`);
    expect(await page.text()).toContain('<div id="root">');
    expect((await fetch(`${url}/`)).status).toBe(404);
  });

  it('takes a body that something else has read before', async () => {
    const fetched: Request[] = [];
    const handle = toNodeHandler({
      fetch: async (request) => {
        fetched.push(request);
        return new Response(await request.text());
      },
    });
    const server = createServer((request, response) => {
      request.resume().on('end', () => {
        const parsed = { body: { a: 1 }, originalUrl: '/whole/path' };
        void handle(Object.assign(request, parsed), response);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    ends.push(async () => server.close());
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://localhost:${port}/path`, { method: 'POST', body: '{}' });
    expect(await response.text()).toBe('{"a":1}');
    expect(fetched[0]?.url).toBe(`http://localhost:${port}/whole/path`);
  });

  it('believes only its own proxies about the sender', async () => {
    const seen: unknown[] = [];
    const ask = async (trustedProxies: number, publicUrl?: string) => {
      const handle = toNodeHandler(
        {
          fetch: async (request, context) => {
            seen.push([context?.clientIp, new URL(request.url).origin]);
            return new Response('');
          },
        },
        { trustedProxies, publicUrl },
      );
      const server = createServer((request, response) => void handle(request, response));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      ends.push(async () => server.close());
      const { port } = server.address() as AddressInfo;
      await fetch(`http://127.0.0.1:${port}/`, {
        headers: { 'x-forwarded-for': '6.6.6.6, 1.2.3.4, 10.0.0.1', 'x-forwarded-proto': 'https' },
      });
      return `127.0.0.1:${port}`;
    };
    const direct = await ask(0);
    const behind = await ask(2);
    await ask(1, 'https://errors.example.com/');
    expect(seen).toEqual([
      ['127.0.0.1', `http://${direct}`],
      ['1.2.3.4', `https://${behind}`],
      ['10.0.0.1', 'https://errors.example.com'],
    ]);
  });
});
