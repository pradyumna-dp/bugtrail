import { type BugtrailConfig, type ResolvedConfig, resolveConfig } from './config.js';
import { errorResponse, HttpError, json } from './http.js';
import { createPipeline, INGEST_CORS, ingestPreflight } from './ingest.js';
import { deleteExpiredData, type MaintenanceResult } from './maintenance.js';
import { read } from './read.js';
import { SchemaOutdatedError } from './storage.js';

export interface HandlerContext {
  /**
   * Keeps the runtime alive until the promise settles, after the response is sent. Without it,
   * events are processed before the response.
   */
  waitUntil?(promise: Promise<unknown>): void;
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

export function createBugtrail(input: BugtrailConfig): Bugtrail {
  const config = resolveConfig(input);
  const pipeline = createPipeline(config);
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
      return deleteExpiredData(config);
    },

    async fetch(request, context = {}) {
      const path = routePath(request, config);
      const cors = path === INGEST ? INGEST_CORS : undefined;
      try {
        if (path === null) throw new HttpError(404, 'not_found', 'Not found');
        if (path === INGEST && request.method === 'OPTIONS') return ingestPreflight();
        await requireSchema();
        if (path === INGEST) {
          if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Use POST');
          return await pipeline.ingest(request, context);
        }
        return await route(request, path, config);
      } catch (error) {
        if (error instanceof HttpError) return errorResponse(error, cors);
        config.onError(error);
        const failure =
          error instanceof SchemaOutdatedError
            ? new HttpError(503, 'schema_outdated', error.message)
            : new HttpError(500, 'internal_error', 'Something went wrong; see the server log');
        return errorResponse(failure, cors);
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
    await config.storage.checkSchema();
    return json({ status: 'ok' });
  }
  if (path.startsWith(API)) {
    if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Use GET');
    const response = await read(request, path.slice(API.length), config);
    if (response) return response;
  }
  throw new HttpError(404, 'not_found', 'Not found');
}
