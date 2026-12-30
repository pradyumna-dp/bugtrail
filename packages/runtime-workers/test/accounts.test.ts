import { env } from 'cloudflare:workers';
import { inviteUser, renewInvitation } from 'bugtrail-core';
import { beforeAll, describe, expect, it } from 'vitest';
import { Client, newEmail, ORIGIN, proofOf, setUp } from './api-client.js';

let t: Awaited<ReturnType<typeof setUp>>;
beforeAll(async () => {
  t = await setUp();
});

describe('invitations', () => {
  it('lets the invited person choose a password, once', async () => {
    const email = newEmail();
    const { token } = await inviteUser(t.storage, { email: email.toUpperCase() });
    const client = new Client(t.app);
    expect((await client.post('auth/invite', { token })).body).toMatchObject({
      email,
      isReset: false,
    });
    const accept = { token, name: 'Sam', proof: proofOf('first') };
    expect((await client.post('auth/accept', accept)).body).toMatchObject({ email, name: 'Sam' });
    expect((await client.get('auth/me')).body).toMatchObject({ email });
    expect((await client.post('auth/accept', accept)).status).toBe(404);
  });

  it('refuses an expired link', async () => {
    const { user, token } = await inviteUser(t.storage, { email: newEmail() });
    await t.storage.updateUser({ ...user, inviteExpiresAt: Date.now() - 1 });
    expect((await new Client(t.app).post('auth/invite', { token })).status).toBe(404);
  });

  it('ends every session when a password is reset', async () => {
    const { client, user } = await t.person();
    const current = await t.storage.getUser(user.id);
    if (!current) throw new Error('missing');
    const { token } = await renewInvitation(t.storage, current);
    expect((await client.get('auth/me')).status).toBe(200);
    const other = new Client(t.app);
    await other.ok('POST', 'auth/accept', { token, name: 'Sam', proof: proofOf('second') });
    expect((await client.get('auth/me')).status).toBe(401);
    const old = { email: user.email, proof: proofOf('first') };
    expect((await client.post('auth/login', old)).status).toBe(401);
    expect((await client.post('auth/login', { ...old, proof: proofOf('second') })).status).toBe(
      200,
    );
  });
});

describe('logging in', () => {
  it('sets a cookie that scripts and other sites cannot use', async () => {
    const { user } = await t.person();
    const client = new Client(t.app);
    const login = { email: ` ${user.email.toUpperCase()} `, proof: proofOf('first') };
    const answer = await client.post('auth/login', login);
    expect(answer.status).toBe(200);
    const cookie = answer.headers.get('set-cookie');
    for (const part of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/']) {
      expect(cookie).toContain(part);
    }
    expect((await client.get('auth/me')).status).toBe(200);
    const before = client.cookie;
    await client.ok('POST', 'auth/logout');
    client.cookie = before;
    expect((await client.get('auth/me')).status).toBe(401);
  });

  it('answers the same for an unknown email and a wrong password', async () => {
    const { user } = await t.person();
    const client = new Client(t.app);
    const wrong = await client.post('auth/login', { email: user.email, proof: proofOf('no') });
    const unknown = await client.post('auth/login', { email: newEmail(), proof: proofOf('no') });
    expect([wrong.status, wrong.body]).toEqual([unknown.status, unknown.body]);

    const salt = async (email: string) => (await client.post('auth/salt', { email })).body.salt;
    const nobody = newEmail();
    expect(await salt(user.email)).toMatch(/^[0-9a-f]{64}$/);
    expect(await salt(nobody)).toMatch(/^[0-9a-f]{64}$/);
    expect(await salt(nobody)).toBe(await salt(nobody));
    expect(await salt(nobody)).not.toBe(await salt(user.email));
  });

  it('locks the account after ten wrong passwords', async () => {
    const { user } = await t.person();
    const client = new Client(t.app);
    const login = (password: string) =>
      client.post('auth/login', { email: user.email, proof: proofOf(password) });
    for (let i = 0; i < 10; i++) expect((await login('wrong')).status).toBe(401);
    const locked = await login('first');
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(200);
  });

  it('stores neither passwords, session tokens nor invitation tokens', async () => {
    const { client } = await t.person();
    const { token } = await inviteUser(t.storage, { email: newEmail() });
    const dump = JSON.stringify(
      await env.DB.batch(
        ['users', 'sessions'].map((table) => env.DB.prepare(`SELECT * FROM bugtrail_${table}`)),
      ),
    );
    expect(dump).not.toContain(proofOf('first'));
    expect(dump).not.toContain(client.cookie.split('=')[1]);
    expect(dump).not.toContain(token);
  });

  it('refuses changes started by another website', async () => {
    const { client } = await t.person({ isOwner: true });
    const attempt = (headers: Record<string, string>) =>
      client.send('POST', 'projects', { name: 'X' }, headers);
    expect((await attempt({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await attempt({ 'sec-fetch-site': 'same-site' })).status).toBe(403);
    expect((await attempt({ 'sec-fetch-site': '', origin: 'https://evil.example' })).status).toBe(
      403,
    );
    expect((await attempt({ 'sec-fetch-site': '', origin: ORIGIN })).status).toBe(201);
  });
});

describe('roles', () => {
  const id = () => t.project.id;

  it('hides projects from people without a role', async () => {
    const { client } = await t.person();
    expect((await client.get('projects')).body.items).toEqual([]);
    for (const path of ['issues', 'usage', 'keys', 'members', 'audit']) {
      expect((await client.get(`projects/${id()}/${path}`)).status, path).toBe(404);
    }
  });

  it.each([
    ['viewer', [200, 403, 403, 403, 403]],
    ['member', [200, 403, 403, 403, 403]],
    ['admin', [200, 200, 200, 201, 403]],
  ] as const)('gives a %s what the role allows', async (role, expected) => {
    const { client } = await t.withRole(role);
    const statuses = [
      await client.get(`projects/${id()}/issues`),
      await client.get(`projects/${id()}/keys`),
      await client.send('PATCH', `projects/${id()}`, { name: 'Shop' }),
      await client.post(`projects/${id()}/keys`, { type: 'read', name: 'x' }),
      await client.post('projects', { name: 'New' }),
    ].map((answer) => answer.status);
    expect(statuses).toEqual(expected);
  });

  it('gives an owner everything', async () => {
    const { client, user } = await t.person({ isOwner: true });
    const created = await client.ok('POST', 'projects', { name: 'Second shop' });
    const names = (await client.ok('GET', 'projects')).items.map((p: { id: string }) => p.id);
    expect(names).toEqual(expect.arrayContaining([id(), created.id]));
    expect((await client.get('users')).status).toBe(200);
    expect((await client.send('DELETE', `users/${user.id}`)).status).toBe(409);
  });

  it('limits a read key to reading', async () => {
    const client = new Client(t.app);
    const headers = { authorization: `Bearer ${t.readKey}` };
    const send = (method: string, path: string, body?: object) =>
      client.send(method, path, body, headers);
    expect((await send('GET', 'projects')).body.items).toHaveLength(1);
    expect((await send('GET', `projects/${id()}/keys`)).status).toBe(403);
    expect((await send('PATCH', `projects/${id()}`, { name: 'X' })).status).toBe(403);
    expect((await send('GET', 'users')).status).toBe(403);
  });
});

describe('settings', () => {
  it('creates and revokes keys, and logs both', async () => {
    const { client } = await t.withRole('admin');
    const path = `projects/${t.project.id}`;
    const allowedOrigins = ['https://shop.example.com'];
    const bad = { type: 'ingest', name: 'web', allowedOrigins: ['shop.example.com'] };
    expect((await client.post(`${path}/keys`, bad)).status).toBe(400);
    const key = await client.ok('POST', `${path}/keys`, { ...bad, allowedOrigins });
    expect(key.key).toMatch(/^bt_ingest_/);

    const list = await client.ok('GET', `${path}/keys`);
    expect(list.items.find((k: { id: string }) => k.id === key.id)).toMatchObject({
      allowedOrigins,
      publicKey: key.key,
      revokedAt: null,
    });
    const secret = await client.ok('POST', `${path}/keys`, { type: 'read', name: 'x' });
    expect(secret.publicKey).toBeNull();
    expect(JSON.stringify(await client.ok('GET', `${path}/keys`))).not.toContain(secret.key);
    expect(JSON.stringify(list)).not.toContain('hash');
    await client.ok('POST', `${path}/keys/${key.id}/revoke`);
    const audit = (await client.ok('GET', `${path}/audit`)).items;
    expect(audit.slice(0, 2).map((e: { action: string }) => e.action)).toEqual([
      'key.revoke',
      'key.create',
    ]);
    expect(JSON.stringify(audit)).not.toContain(key.key);
  });

  it('does not let an admin revoke a key of another project', async () => {
    const { client } = await t.withRole('admin');
    const owner = (await t.person({ isOwner: true })).client;
    const other = await owner.ok('POST', 'projects', { name: 'Other' });
    const key = await owner.ok('POST', `projects/${other.id}/keys`, { type: 'read', name: 'x' });
    const revoke = await client.post(`projects/${t.project.id}/keys/${key.id}/revoke`);
    expect(revoke.status).toBe(404);
  });

  it('shows an agent key without projects to owners only, who can revoke it', async () => {
    const owner = (await t.person({ isOwner: true })).client;
    const admin = (await t.withRole('admin')).client;
    const other = await owner.ok('POST', 'projects', { name: 'Gone' });
    const { id } = await owner.ok('POST', `projects/${other.id}/keys`, {
      type: 'agent',
      name: 'setup',
      permissions: ['setup'],
    });
    await owner.ok('DELETE', `projects/${other.id}`, { name: 'Gone' });

    const keys = `projects/${t.project.id}/keys`;
    const listed = async (client: typeof owner) =>
      (await client.ok('GET', keys)).items.find((key: { id: string }) => key.id === id);
    expect(await listed(admin)).toBeUndefined();
    expect((await admin.post(`${keys}/${id}/revoke`)).status).toBe(404);
    expect(await listed(owner)).toMatchObject({ projectIds: [], revokedAt: null });
    await owner.ok('POST', `${keys}/${id}/revoke`);
    expect((await listed(owner)).revokedAt).not.toBeNull();
  });

  it('invites a new person and gives a known one access', async () => {
    const { client } = await t.withRole('admin');
    const members = `projects/${t.project.id}/members`;
    const email = newEmail();
    const invited = await client.ok('POST', members, { email, role: 'viewer' });
    expect(invited).toMatchObject({ isPending: true, role: 'viewer' });
    const guest = new Client(t.app);
    const accept = { token: invited.inviteToken, name: 'Guest', proof: proofOf('guest') };
    await guest.ok('POST', 'auth/accept', accept);
    expect((await guest.get(`projects/${t.project.id}/issues`)).status).toBe(200);

    // Someone with a password only changes role: an admin must not be able to reset it.
    const again = await client.ok('POST', members, { email, role: 'member' });
    expect(again.inviteToken).toBeNull();
    await client.ok('PUT', `${members}/${invited.id}`, { role: 'viewer' });
    await client.ok('DELETE', `${members}/${invited.id}`);
    expect((await guest.get(`projects/${t.project.id}/issues`)).status).toBe(404);
  });

  it('lets only an owner reset a password or delete a person', async () => {
    const { user } = await t.person();
    const admin = (await t.withRole('admin')).client;
    expect((await admin.post(`users/${user.id}/reset`)).status).toBe(403);
    expect((await admin.send('DELETE', `users/${user.id}`)).status).toBe(403);
    const owner = (await t.person({ isOwner: true })).client;
    expect((await owner.ok('POST', `users/${user.id}/reset`)).inviteToken).toBeTruthy();
    await owner.ok('DELETE', `users/${user.id}`);
    expect(await t.storage.getUser(user.id)).toBeNull();
  });
});
