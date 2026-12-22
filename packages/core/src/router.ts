import type { z } from 'zod';
import type { Role } from './account-storage.js';
import type { Principal } from './accounts.js';
import type { ResolvedConfig } from './config.js';
import { HttpError, readTextWithLimit } from './http.js';

const MAX_BODY_BYTES = 64 * 1024;

export interface Call {
  request: Request;
  config: ResolvedConfig;
  query: URLSearchParams;
  /** The values of `:name` parts in the route, in order. */
  params: string[];
  who: Principal;
}

export type Route = [method: string, pattern: string, handler: (call: Call) => Promise<Response>];

/** Finds the handler for a path such as "projects/1/keys", or explains what is wrong. */
export function match(routes: readonly Route[], method: string, path: string) {
  const parts = path.split('/');
  let pathExists = false;
  for (const [routeMethod, pattern, handler] of routes) {
    const expected = pattern.split('/');
    if (expected.length !== parts.length) continue;
    const params: string[] = [];
    const fits = expected.every((part, i) => {
      if (!part.startsWith(':')) return part === parts[i];
      params.push(parts[i] ?? '');
      return parts[i] !== '';
    });
    if (!fits) continue;
    if (routeMethod === method) return { handler, params };
    pathExists = true;
  }
  if (pathExists) throw new HttpError(405, 'method_not_allowed', `${method} is not possible here`);
  throw notFound();
}

export const notFound = () => new HttpError(404, 'not_found', 'Not found');

/** Another project's data answers exactly like data that does not exist. */
export function requireRole({ who }: Call, projectId: string, role: Role): void {
  if (who.can(projectId, role)) return;
  if (!who.can(projectId, 'viewer')) throw notFound();
  throw new HttpError(403, 'not_allowed', `This needs the ${role} role in this project`);
}

export function requireOwner({ who }: Call): void {
  if (!who.isOwner) throw new HttpError(403, 'not_allowed', 'Only an owner can do this');
}

export async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = JSON.parse(await readTextWithLimit(request, MAX_BODY_BYTES));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'invalid_json', 'The body is not valid JSON');
  }
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
  throw new HttpError(400, 'invalid_body', problems.join('; '));
}

/** Records who changed what. Never put a secret in the detail. */
export function audit(call: Call, action: string, projectId: string | null, detail: string) {
  const { config, who } = call;
  return config.storage.addAudit({ at: Date.now(), actor: who.label, action, projectId, detail });
}
