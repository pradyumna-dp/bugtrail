import { type Principal, requireSameOrigin, sessionPrincipal } from './accounts.js';
import { alertRoutes } from './alert-api.js';
import { authenticate } from './auth.js';
import { createAuthApi } from './auth-api.js';
import { type BugtrailConfig, type ResolvedConfig, resolveConfig } from './config.js';
import { DatabaseUnavailableError, patiently } from './databases.js';
import { errorResponse, HttpError, json } from './http.js';
import { createPipeline, INGEST_CORS, ingestPreflight } from './ingest.js';
import { insightRoutes } from './insight-api.js';
import { type MaintenanceResult, runMaintenance } from './maintenance.js';
import { createMcp } from './mcp.js';
import { OTLP_PATHS, otlpErrorResponse } from './otlp.js';
import { readRoutes } from './read.js';
import { match, type Route } from './router.js';
import { settingsRoutes } from './settings-api.js';
import { statusRoutes } from './status-api.js';
import { SchemaOutdatedError } from './storage.js';

export interface HandlerContext {
  /**
   * Keeps the runtime alive until the promise settles, after the response is sent. Without it,
   * events are processed before the response.
   */
  waitUntil?(promise: Promise<unknown>): void;
  /** The address the request came from, for projects that keep it. It must be one nobody can fake. */
  clientIp?: string | undefined;
}

export interface Bugtrail {
  fetch(request: Request, context?: HandlerContext): Promise<Response>;
  /**
   * Processes one job taken from the queue. Rejects, after calling `onError`, when the job should be
   * tried again later.
   */
  processJob(job: unknown): Promise<void>;
  /** Deletes data past its retention period. Run it on a schedule, such as every hour. */
  runMaintenance(): Promise<MaintenanceResult>;
}

const API = '/api/v1/';
const INGEST = `${API}events`;
const AUTH = `${API}auth/`;
const ROUTES: Route[] = [
  ...readRoutes,
  ...insightRoutes,
  ...statusRoutes,
  ...settingsRoutes,
  ...alertRoutes,
];

export function createBugtrail(input: BugtrailConfig): Bugtrail {
  const config = resolveConfig(input);
  const pipeline = createPipeline(config);
  const authApi = createAuthApi(config);
  const mcp = createMcp(config);
  let schemaReady = false;

  async function requireSchema() {
    // Only success is remembered, so a database migrated later starts working without a restart.
    if (schemaReady) return;
    await config.storage.checkSchema();
    schemaReady = true;
  }

  return {
    async processJob(job) {
      try {
        await requireSchema();
        await pipeline.processJob(job);
      } catch (error) {
        config.onError(error);
        throw error;
      }
    },

    async runMaintenance() {
      await requireSchema();
      return runMaintenance(config);
    },

    async fetch(request, context = {}) {
      const path = routePath(request, config);
      const signal =
        path !== null && Object.hasOwn(OTLP_PATHS, path) ? OTLP_PATHS[path] : undefined;
      const isIngest = path === INGEST || signal !== undefined;
      const cors = isIngest ? INGEST_CORS : undefined;
      const failed = (error: HttpError) =>
        signal ? otlpErrorResponse(request, error, INGEST_CORS) : errorResponse(error, cors);
      try {
        if (path === null) throw new HttpError(404, 'not_found', 'Not found');
        if (isIngest && request.method === 'OPTIONS') return ingestPreflight();
        await requireSchema();
        if (isIngest) {
          if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST');
          return await (signal
            ? pipeline.ingestOtlp(request, signal, context)
            : pipeline.ingest(request, context));
        }
        if (path === '/mcp') return await mcp(request);
        if (path.startsWith(AUTH)) return await authApi(request, path.slice(AUTH.length));
        return await route(request, path, config);
      } catch (error) {
        if (error instanceof HttpError) return failed(error);
        config.onError(error);
        const failure =
          error instanceof SchemaOutdatedError
            ? new HttpError(503, 'schema_outdated', error.message)
            : error instanceof DatabaseUnavailableError
              ? new HttpError(503, 'database_unavailable', error.message)
              : new HttpError(
                  path === '/healthz' ? 503 : 500,
                  'internal_error',
                  'Something went wrong; see the server log',
                );
        return failed(failure);
      }
    },
  };
}

function routePath(request: Request, { basePath }: ResolvedConfig): string | null {
  const { pathname } = new URL(request.url);
  return pathname.startsWith(`${basePath}/`) ? pathname.slice(basePath.length) : null;
}

async function route(request: Request, path: string, config: ResolvedConfig): Promise<Response> {
  if (path === '/healthz') {
    // Read something real, so a database that went away after startup is noticed.
    const [main, ...extra] = config.databases;
    await main.storage.checkSchema();
    const checks = await Promise.allSettled(
      extra.map(({ name, storage }) => patiently(name ?? '', storage.checkSchema())),
    );
    const unavailable = checks.filter(({ status }) => status === 'rejected').length;
    // Still "ok", because the other projects work. How many are away is no secret; their names are.
    return json({ status: 'ok', ...(unavailable > 0 && { unavailableDatabases: unavailable }) });
  }
  if (path.startsWith(API)) {
    const { handler, params } = match(ROUTES, request.method, path.slice(API.length));
    const who = await identify(request, config);
    return handler({ request, config, params, who, query: new URL(request.url).searchParams });
  }
  throw new HttpError(404, 'not_found', 'Not found');
}

/** A read key comes in the Authorization header; a person has a session cookie. */
async function identify(request: Request, { storage }: ResolvedConfig): Promise<Principal> {
  const authorization = request.headers.get('authorization');
  if (authorization !== null) {
    const bearer = /^Bearer (\S+)$/i.exec(authorization)?.[1];
    const key = await authenticate((hash) => storage.findKeyByHash(hash), bearer, 'read');
    return {
      label: `key "${key.name}"`,
      user: null,
      isOwner: false,
      projects: key.projectIds,
      can: (projectId, role) => role === 'viewer' && key.projectIds.includes(projectId),
    };
  }
  const person = await sessionPrincipal(storage, request);
  if (!person) throw new HttpError(401, 'not_logged_in', 'Log in, or send a read key');
  if (request.method !== 'GET') requireSameOrigin(request);
  return person;
}
