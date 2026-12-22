import { z } from 'zod';
import {
  acceptInvitation,
  checkPassword,
  findInvited,
  normalizeEmail,
  PASSWORD_ITERATIONS,
  passwordSalt,
  requireSameOrigin,
  sessionCookie,
  sessionPrincipal,
  sessionToken,
  startSession,
  userPrincipal,
} from './accounts.js';
import type { ResolvedConfig } from './config.js';
import { sha256Hex } from './crypto.js';
import { HttpError, json } from './http.js';
import { memoryRateLimiter } from './rate-limit.js';
import { notFound, readBody } from './router.js';

const email = z.string().max(200);
const proof = z.string().regex(/^[0-9a-f]{64}$/, 'must be a password proof');
const token = z.string().min(20).max(100);

const saltBody = z.object({ email });
const loginBody = z.object({ email, proof });
const inviteBody = z.object({ token });
const acceptBody = z.object({ token, name: z.string().trim().min(1).max(100), proof });

type AuthApi = (request: Request, path: string) => Promise<Response>;

/** Logging in and out. These endpoints answer people who are not logged in yet. */
export function createAuthApi(config: ResolvedConfig): AuthApi {
  const { basePath, storage } = config;
  // Slows guessing before it reaches the database, where each account also locks itself.
  const attempts = memoryRateLimiter({ eventsPerMinute: 20 });

  async function me(request: Request): Promise<Response> {
    const who = await sessionPrincipal(storage, request);
    if (!who?.user) throw new HttpError(401, 'not_logged_in', 'Log in first');
    const { id, email, name, isOwner } = who.user;
    return json({ id, email, name, isOwner });
  }

  async function logIn(request: Request, user: Parameters<typeof startSession>[1]) {
    const session = await startSession(storage, user);
    const { id, email, name, isOwner } = user;
    return json({ id, email, name, isOwner }, 200, {
      'set-cookie': sessionCookie(request, basePath, session),
    });
  }

  return async (request, path) => {
    if (path === 'me' && request.method === 'GET') return me(request);
    if (request.method !== 'POST') throw notFound();
    requireSameOrigin(request);

    switch (path) {
      case 'salt': {
        const body = await readBody(request, saltBody);
        const salt = await passwordSalt(storage, body.email);
        return json({ salt, iterations: PASSWORD_ITERATIONS });
      }
      case 'login': {
        const body = await readBody(request, loginBody);
        if (!(await attempts.take(normalizeEmail(body.email), 1))) {
          throw new HttpError(429, 'locked', 'Too many tries. Wait a minute', {
            'retry-after': '60',
          });
        }
        return logIn(request, await checkPassword(storage, body));
      }
      case 'invite': {
        const user = await findInvited(storage, (await readBody(request, inviteBody)).token);
        return json({ email: user.email, name: user.name, isReset: user.passwordHash !== null });
      }
      case 'accept': {
        const user = await acceptInvitation(storage, await readBody(request, acceptBody));
        const who = await userPrincipal(storage, user);
        await storage.addAudit({
          at: Date.now(),
          actor: who.label,
          action: 'user.accept',
          projectId: null,
          detail: user.email,
        });
        return logIn(request, user);
      }
      case 'logout': {
        const session = sessionToken(request);
        if (session) await storage.deleteSession(await sha256Hex(session));
        return json({}, 200, { 'set-cookie': sessionCookie(request, basePath, null) });
      }
    }
    throw notFound();
  };
}
