import { beforeAll, describe, expect, it } from 'vitest';
import { type Client, setUp } from './api-client.js';

let t: Awaited<ReturnType<typeof setUp>>;
let member: Client;
let admin: Client;
beforeAll(async () => {
  t = await setUp();
  member = (await t.withRole('member')).client;
  admin = (await t.withRole('admin')).client;
});

async function newIssue(message: string, release = '1.0.0') {
  await t.sendEvents({ error: { type: 'Error', message }, release });
  const issue = (await member.ok('GET', `projects/${t.project.id}/issues`)).items.find(
    (i: { message: string }) => i.message === message,
  );
  return issue.id as string;
}
const setStatus = (issueIds: string[], status: string, client = member) =>
  client.post(`projects/${t.project.id}/issues/status`, { issueIds, status });
const statusOf = async (id: string) => (await member.ok('GET', `issues/${id}`)).status;

describe('changing a status', () => {
  it('changes several issues at once and undoes one', async () => {
    const ids = [await newIssue('bulk one'), await newIssue('bulk two')];
    const { body } = await setStatus(ids, 'ignored');
    expect(body.changed.map((c: { issueId: string }) => c.issueId)).toEqual(ids);
    const history = (await member.ok('GET', `issues/${ids[0]}/history`)).items;
    expect(history).toMatchObject([{ from: 'open', to: 'ignored', by: 'Sam' }]);
    await member.ok('DELETE', `issues/${ids[0]}/history/${history[0].id}`);
    expect([await statusOf(ids[0] ?? ''), await statusOf(ids[1] ?? '')]).toEqual([
      'open',
      'ignored',
    ]);
    const audit = (await admin.ok('GET', `projects/${t.project.id}/audit`)).items;
    expect(audit[0]).toMatchObject({ action: 'status.undo', detail: 'Open to Ignored, on Error' });
  });

  it('refuses an older change, an unknown status, and Regressed', async () => {
    const id = await newIssue('order');
    await setStatus([id], 'progress');
    await setStatus([id], 'resolved');
    const history = (await member.ok('GET', `issues/${id}/history`)).items;
    expect((await member.send('DELETE', `issues/${id}/history/${history[1].id}`)).status).toBe(409);
    expect((await setStatus([id], 'nonsense')).status).toBe(400);
    expect((await setStatus([id], 'regressed')).status).toBe(400);
  });

  it('is not for viewers, strangers or read keys', async () => {
    const id = await newIssue('rights');
    const viewer = (await t.withRole('viewer')).client;
    const stranger = (await t.person()).client;
    expect((await setStatus([id], 'resolved', viewer)).status).toBe(403);
    expect((await setStatus([id], 'resolved', stranger)).status).toBe(404);
    expect((await stranger.get(`issues/${id}/history`)).status).toBe(404);
    const key = { authorization: `Bearer ${t.readKey}` };
    const path = `projects/${t.project.id}/issues/status`;
    const byKey = await stranger.send('POST', path, { issueIds: [id], status: 'resolved' }, key);
    expect(byKey.status).toBe(403);
    expect(await statusOf(id)).toBe('open');
  });
});

describe('a resolved issue', () => {
  const again = (message: string, release: string) =>
    t.sendEvents({ error: { type: 'Error', message }, release });

  it('comes back as Regressed in a newer release only', async () => {
    const id = await newIssue('comes back', '1.0.0');
    await setStatus([id], 'resolved');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await again('comes back', '1.0.0');
    expect(await statusOf(id)).toBe('resolved');
    await again('comes back', '1.1.0');
    expect(await statusOf(id)).toBe('regressed');
    const history = (await member.ok('GET', `issues/${id}/history`)).items;
    expect(history[0]).toMatchObject({ to: 'regressed', by: null, note: 'Seen again in 1.1.0' });
  });
});

describe("a team's own statuses", () => {
  const path = () => `projects/${t.project.id}/statuses`;

  it('can be added, renamed, used and deleted', async () => {
    const created = await admin.ok('POST', path(), { label: 'Waiting' });
    expect(created).toMatchObject({ label: 'Waiting', style: 'spare-1', canBeSet: true });
    await admin.ok('PATCH', `${path()}/${created.id}`, { label: 'On hold' });
    await admin.ok('PATCH', `${path()}/open`, { label: 'New' });
    const labels = (await member.ok('GET', path())).items.map((s: { label: string }) => s.label);
    expect(labels).toEqual(['New', 'In progress', 'Resolved', 'Ignored', 'Regressed', 'On hold']);

    const id = await newIssue('custom');
    expect((await setStatus([id], created.id)).status).toBe(200);
    expect((await admin.send('DELETE', `${path()}/${created.id}`)).status).toBe(409);
    await setStatus([id], 'open');
    await admin.ok('DELETE', `${path()}/${created.id}`);
    // The history still names it, but there is no way back to it.
    const [latest, first] = (await member.ok('GET', `issues/${id}/history`)).items;
    expect(first.to).toBe(created.id);
    expect((await member.send('DELETE', `issues/${id}/history/${latest.id}`)).status).toBe(409);
  });

  it('are managed by admins only', async () => {
    expect((await member.post(path(), { label: 'X' })).status).toBe(403);
    expect((await admin.send('DELETE', `${path()}/open`)).status).toBe(404);
    expect((await admin.post(path(), { label: 'x'.repeat(19) })).status).toBe(400);
  });
});
