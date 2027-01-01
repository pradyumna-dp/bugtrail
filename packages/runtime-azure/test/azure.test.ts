import { createBugtrail, createKey, createProject } from 'bugtrail-core';
import { expect, it } from 'vitest';
import { memoryStorage } from '../../core/test/memory-storage.js';
import { type AzureRequest, toAzureHandler } from '../src/index.js';

const incoming = (method: string, url: string, headers: Record<string, string>, body = '') => {
  const request: AzureRequest = {
    method,
    url,
    headers: new Headers(headers),
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  };
  return request;
};

it('answers, and has stored the error by then', async () => {
  const { storage } = memoryStorage();
  const { id } = await createProject(storage, { name: 'Shop' });
  const { key } = await createKey(storage, { type: 'ingest', name: 'w', projectIds: [id] });
  const ui = {
    respond: (_: string, pathname: string) =>
      pathname === '/' ? new Response('<html>', { headers: { etag: '"1"' } }) : undefined,
  };
  const handler = toAzureHandler(createBugtrail({ storage }), { ui });
  const event = {
    eventId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    platform: 'web',
    error: { type: 'Error', message: '🐛' },
  };
  const response = await handler(
    incoming(
      'POST',
      'http://x.azurewebsites.net/api/v1/events',
      { 'x-bugtrail-key': key },
      JSON.stringify({ events: [event] }),
    ),
  );
  expect(response.status).toBe(202);
  expect(new TextDecoder().decode(response.body)).toContain('"accepted":1');
  expect((await storage.listIssues(id, { limit: 5 })).items).toMatchObject([{ message: '🐛' }]);

  const page = await handler(incoming('GET', 'http://x.azurewebsites.net/', {}));
  expect(page).toMatchObject({ status: 200, headers: { etag: '"1"' } });
  expect(new TextDecoder().decode(page.body)).toBe('<html>');
});

it('knows its address and the sender behind the proxy of Azure', async () => {
  const seen: unknown[] = [];
  const bugtrail = {
    fetch: async (request: Request, context?: { clientIp?: string | undefined }) => {
      seen.push([request.url, context?.clientIp]);
      return new Response(null, { status: 204, headers: { 'set-cookie': 'a=1; HttpOnly' } });
    },
  };
  const headers = (from: string) => ({ 'x-forwarded-proto': 'https', 'x-forwarded-for': from });
  const handler = toAzureHandler(bugtrail);
  const response = await handler(
    incoming('GET', 'http://x.azurewebsites.net/a?b=1', headers('6.6.6.6, 1.2.3.4:5678')),
  );
  expect(response).toEqual({ status: 204, headers: { 'set-cookie': 'a=1; HttpOnly' } });
  await handler(incoming('GET', 'http://x/', headers('[2001:db8::1]:99')));
  await toAzureHandler(bugtrail, { publicUrl: 'https://errors.example.com/' })(
    incoming('GET', 'http://x/', headers('2001:db8::2')),
  );
  expect(seen).toEqual([
    ['https://x.azurewebsites.net/a?b=1', '1.2.3.4'],
    ['https://x/', '2001:db8::1'],
    ['https://errors.example.com/', '2001:db8::2'],
  ]);
});
