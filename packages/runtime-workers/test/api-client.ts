import { env } from 'cloudflare:workers';
import {
  type Bugtrail,
  type BugtrailConfig,
  createBugtrail,
  createKey,
  createProject,
  inviteUser,
  type Role,
} from 'bugtrail-core';
import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { expect } from 'vitest';

export const ORIGIN = 'https://errors.example.com';

// biome-ignore lint/suspicious/noExplicitAny: test code reads many small shapes of JSON.
type Json = any;

export interface Answer {
  status: number;
  body: Json;
  headers: Headers;
}

/** Stands in for a browser tab: it keeps its cookie and sends the headers a browser would. */
export class Client {
  cookie = '';
  constructor(readonly app: Bugtrail) {}

  async send(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Answer> {
    const response = await this.app.fetch(
      new Request(`${ORIGIN}/api/v1/${path}`, {
        method,
        headers: {
          'sec-fetch-site': 'same-origin',
          ...(this.cookie && { cookie: this.cookie }),
          ...headers,
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      }),
    );
    const cookie = response.headers.get('set-cookie');
    if (cookie) this.cookie = cookie.split(';')[0]?.replace(/=$/, '=gone') ?? '';
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  get = (path: string) => this.send('GET', path);
  post = (path: string, body: unknown = {}) => this.send('POST', path, body);

  /** For steps that only prepare a test. */
  async ok(method: string, path: string, body?: unknown): Promise<Json> {
    const answer = await this.send(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBeLessThan(300);
    return answer.body;
  }
}

/** What the browser makes from a password. The server only sees that it is 64 hex characters. */
export const proofOf = (password: string) =>
  Array.from(new TextEncoder().encode(password.padEnd(32, '.')).slice(0, 32), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

export const newEmail = () => `${crypto.randomUUID()}@example.com`;

export async function setUp(config: Partial<BugtrailConfig> = {}) {
  await migrate(env.DB);
  const storage = d1Storage(env.DB);
  const app = createBugtrail({ storage, onError: (error) => console.error(error), ...config });

  async function person(options: { isOwner?: boolean; email?: string } = {}) {
    const { user, token } = await inviteUser(storage, { email: newEmail(), ...options });
    const client = new Client(app);
    await client.ok('POST', 'auth/accept', { token, name: 'Sam', proof: proofOf('first') });
    return { client, user };
  }

  const project = await createProject(storage, { name: 'Shop' });
  const projectIds = [project.id];
  const ingest = await createKey(storage, { type: 'ingest', name: 'web', projectIds });
  const read = await createKey(storage, { type: 'read', name: 'script', projectIds });

  return {
    app,
    storage,
    project,
    readKey: read.key,
    person,
    async withRole(role: Role) {
      const someone = await person();
      await storage.setRole(project.id, someone.user.id, role);
      return someone;
    },
    async sendEvents(...events: object[]) {
      const response = await app.fetch(
        new Request(`${ORIGIN}/api/v1/events`, {
          method: 'POST',
          headers: { 'x-bugtrail-key': ingest.key },
          body: JSON.stringify({
            events: events.map((event) => ({
              eventId: crypto.randomUUID(),
              timestamp: new Date().toISOString(),
              platform: 'web',
              error: { type: 'Error', message: 'boom' },
              ...event,
            })),
          }),
        }),
      );
      expect(response.status).toBe(202);
    },
  };
}
