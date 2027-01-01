import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type Client, setUp } from './api-client.js';

const SECRET = 'a-long-random-secret-of-the-install-1234';
const HOOK = 'https://hooks.example.com/T1/very-secret-part';
const outside = vi.fn<typeof fetch>();

let t: Awaited<ReturnType<typeof setUp>>;
let admin: Client;
const path = (rest = '') => `projects/${t.project.id}/alerts${rest}`;
const bodies = () => outside.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
const slack = (more = {}) => ({
  kind: 'slack',
  name: 'team',
  includeMessage: true,
  target: { url: HOOK },
  ...more,
});
const error = (message: string) => ({ error: { type: 'Error', message } });
/** Digits are ignored when errors are grouped, so different issues need different letters. */
const letters = (i: number) => String.fromCharCode(97 + i).repeat(3);

beforeEach(async () => {
  outside.mockReset().mockImplementation(async () => new Response('ok'));
  vi.stubGlobal('fetch', outside);
  t = await setUp({
    alerts: { encryptionSecret: SECRET },
    limits: { maxAlertsPerHour: 3 },
  });
  admin = (await t.withRole('admin')).client;
});
afterEach(() => vi.unstubAllGlobals());

it('keeps the address encrypted, and shows it to nobody', async () => {
  const added = await admin.ok('POST', path(), slack());
  expect(added).toMatchObject({ kind: 'slack', hint: 'hooks.example.com', signingSecret: null });
  const listed = await admin.ok('GET', path());
  const audit = await admin.ok('GET', `projects/${t.project.id}/audit`);
  expect(JSON.stringify([added, listed, audit])).not.toMatch(/very-secret|sealed/);
  const { results } = await env.DB.prepare('SELECT * FROM bugtrail_alert_channels').all();
  expect(JSON.stringify(results)).not.toContain('very-secret');

  const member = (await t.withRole('member')).client;
  expect((await member.get(path())).status).toBe(403);
  expect((await member.post(path(), slack())).status).toBe(403);
});

it('says what is wrong with a channel, and needs a key to store one', async () => {
  const wrong = await admin.post(path(), slack({ target: { url: 'http://10.0.0.1/x' } }));
  expect(wrong).toMatchObject({ status: 400 });
  expect(wrong.body.error.message).toContain('url: must be an address on the internet');
  const target = {
    host: 'smtp.b.co',
    port: 465,
    username: 'u',
    password: 'very-secret',
    from: 'x@b.co',
  };
  const mail = (to: string) => slack({ kind: 'email', target: { ...target, to: [to] } });
  expect((await admin.post(path(), mail('a@b.co\r\nBCC: x@y.co'))).status).toBe(400);
  // This runtime cannot reach a mail server.
  expect((await admin.post(path(), mail('a@b.co'))).status).toBe(409);

  const connect = vi.fn(() => Promise.reject(new Error('very-secret refused')));
  t = await setUp({ alerts: { encryptionSecret: SECRET, connect } });
  admin = (await t.withRole('admin')).client;
  const { id, hint } = await admin.ok('POST', path(), mail('a@b.co'));
  expect(hint).toBe('a@b.co through smtp.b.co');
  const { problem } = await admin.ok('POST', path(`/${id}/test`));
  expect(problem).toBe('Could not connect to the mail server. Check its name and port.');
  expect(connect).toHaveBeenCalledOnce();

  t = await setUp();
  admin = (await t.withRole('admin')).client;
  expect(await admin.ok('GET', path())).toMatchObject({ canStore: false, items: [] });
  const refused = await admin.post(path(), slack());
  expect(refused).toMatchObject({ status: 409, body: { error: { code: 'no_encryption_key' } } });
});

it('tells about a new error once, and again when a resolved one comes back', async () => {
  await admin.ok('POST', path(), slack());
  await admin.ok('POST', path(), slack({ name: 'quiet', includeMessage: false }));
  await t.sendEvents({ ...error('Cart is full'), release: '1.0.0' }, error('Cart is full'));
  expect(outside).toHaveBeenCalledTimes(2);
  expect(outside.mock.calls[0]?.[0]).toBe(HOOK);
  expect(outside.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', redirect: 'manual' });
  const texts = bodies().map(({ text }) => text as string);
  expect(texts.filter((text) => text.includes('Cart is full'))).toHaveLength(1);
  const [issue] = (await admin.ok('GET', `projects/${t.project.id}/issues`)).items;
  for (const text of texts) {
    expect(text).toContain('*New error in Shop*');
    expect(text).toContain(`https://errors.example.com/#/p/${t.project.id}/issues/${issue.id}`);
  }

  await admin.ok('POST', `projects/${t.project.id}/issues/status`, {
    issueIds: [issue.id],
    status: 'resolved',
  });
  await t.sendEvents({
    ...error('Cart is full'),
    release: '2.0.0',
    timestamp: new Date(Date.now() + 1000).toISOString(),
  });
  expect(outside).toHaveBeenCalledTimes(4);
  expect(bodies()[2].text).toContain('An error came back in Shop');
});

it('holds alerts back after some in an hour, and sums them up later', async () => {
  await admin.ok('POST', path(), slack());
  for (let i = 0; i < 5; i++) await t.sendEvents(error(`Broken ${letters(i)}`));
  expect(outside).toHaveBeenCalledTimes(3);
  // Nothing is said about an hour that is not over.
  await t.app.runMaintenance();
  expect(outside).toHaveBeenCalledTimes(3);

  await env.DB.prepare('UPDATE bugtrail_alert_counts SET hour = hour - 1').run();
  await t.app.runMaintenance();
  expect(outside).toHaveBeenCalledTimes(4);
  expect(bodies()[3].text).toContain('2 more alerts in Shop');
  await t.app.runMaintenance();
  expect(outside).toHaveBeenCalledTimes(4);
});

it('tries again once, stores the event anyway, and shows why an alert failed', async () => {
  const { id } = await admin.ok('POST', path(), slack());
  outside.mockImplementation(async () => new Response(HOOK, { status: 503 }));
  await t.sendEvents(error('Still stored'));
  expect(outside).toHaveBeenCalledTimes(2);
  expect((await admin.ok('GET', `projects/${t.project.id}/issues`)).items).toHaveLength(1);
  expect((await admin.ok('GET', path())).items[0].lastError).toBe('The address answered 503.');
  const health = await admin.ok('GET', 'health');
  expect(health.projects[0].failingAlerts).toBe(1);

  outside
    .mockReset()
    .mockImplementation(
      async () => new Response(null, { status: 302, headers: { location: 'https://x.co' } }),
    );
  const { problem } = await admin.ok('POST', path(`/${id}/test`));
  expect(problem).toBe('The address answered 302.');
  expect(outside).toHaveBeenCalledTimes(1);

  outside.mockImplementation(async () => new Response('ok'));
  expect(await admin.ok('POST', path(`/${id}/test`))).toEqual({ problem: null });
  expect((await admin.ok('GET', path())).items[0].lastError).toBeNull();
  await admin.ok('DELETE', path(`/${id}`));
  expect((await admin.post(path(`/${id}/test`))).status).toBe(404);
});

it('signs a general webhook the standard way', async () => {
  const added = await admin.ok('POST', path(), slack({ kind: 'webhook' }));
  expect(added.signingSecret).toMatch(/^whsec_/);
  await admin.ok('POST', path(`/${added.id}/test`));
  const init = outside.mock.calls[0]?.[1];
  const headers = init?.headers as Record<string, string>;
  const signed = `${headers['webhook-id']}.${headers['webhook-timestamp']}.${init?.body}`;
  const secret = Uint8Array.from(atob(added.signingSecret.slice(6)), (c) => c.charCodeAt(0));
  const hmac = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', secret, hmac, false, ['verify']);
  const [version, signature = ''] = (headers['webhook-signature'] ?? '').split(',');
  const bytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
  expect(version).toBe('v1');
  expect(await crypto.subtle.verify('HMAC', key, bytes, new TextEncoder().encode(signed))).toBe(
    true,
  );
  expect(bodies()[0]).toMatchObject({
    type: 'test',
    data: { project: { name: 'Shop' }, issue: { type: 'TypeError', environment: 'production' } },
  });
});

it('explains a channel that was stored with another key', async () => {
  const { id } = await admin.ok('POST', path(), slack());
  await env.DB.prepare('UPDATE bugtrail_alert_channels SET sealed = ? WHERE id = ?')
    .bind('v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', id)
    .run();
  const { problem } = await admin.ok('POST', path(`/${id}/test`));
  expect(problem).toContain('encryption key of Bugtrail has changed');
  expect(outside).not.toHaveBeenCalled();
});
