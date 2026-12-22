import { authenticate, cachedKeyLookup } from './auth.js';
import type { Limits, ResolvedConfig } from './config.js';
import { createDropCounter, DAY_MS } from './drops.js';
import { type ParsedBatch, parseBatch } from './event.js';
import type { HandlerContext } from './handler.js';
import { HttpError, json, readTextWithLimit } from './http.js';
import { processAll } from './process.js';

export const INGEST_KEY_HEADER = 'x-bugtrail-key';

/**
 * Any page may read an ingest response: it holds nothing private, and without this the SDK could
 * not tell a rejected key from a network failure. The key's origin list is enforced on the POST.
 */
export const INGEST_CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'retry-after',
};

export function ingestPreflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      ...INGEST_CORS,
      'access-control-allow-methods': 'POST',
      'access-control-allow-headers': `content-type, ${INGEST_KEY_HEADER}`,
      'access-control-max-age': '86400',
    },
  });
}

type Ingest = (request: Request, context: HandlerContext) => Promise<Response>;

/** Creates the ingest endpoint, together with the state it keeps between requests. */
export function createIngest(config: ResolvedConfig): Ingest {
  const { limits, rateLimiter, storage } = config;
  const findKey = cachedKeyLookup(storage);
  const countDropped = createDropCounter(storage);
  /** Projects known to be over quota, with the UTC day that was used up. */
  const fullDays = new Map<string, number>();

  return async (request, context) => {
    const key = await authenticate(findKey, request.headers.get(INGEST_KEY_HEADER), 'ingest');
    const [projectId] = key.projectIds;
    if (!projectId) throw new HttpError(401, 'invalid_key', 'A valid ingest key is required');

    if (key.allowedOrigins && !key.allowedOrigins.includes(request.headers.get('origin') ?? '')) {
      throw new HttpError(403, 'origin_not_allowed', 'This key may not be used from this origin');
    }

    /** Runs work after the response where the runtime can, and before it elsewhere. */
    const inBackground = async (work: Promise<unknown>) => {
      const safe = work.catch(config.onError);
      if (context.waitUntil) context.waitUntil(safe);
      else await safe;
    };
    const drop = async (events: number, code: string, message: string, retryAfter: number) => {
      await inBackground(countDropped(projectId, events));
      return new HttpError(429, code, message, { 'retry-after': String(retryAfter) });
    };
    const checkRate = async (events: number) => {
      let allowed = true;
      try {
        allowed = await rateLimiter.take(key.id, events);
      } catch (error) {
        // Without its limiter the service still has the daily quota, so keep accepting errors.
        config.onError(error);
      }
      if (!allowed) throw await drop(events, 'rate_limited', 'Too many events; slow down', 60);
    };

    // The first event is counted before the body is read, so a flood costs as little as possible.
    await checkRate(1);
    const now = Date.now();
    const today = Math.floor(now / DAY_MS);
    if (fullDays.get(projectId) === today) {
      const untilTomorrow = Math.ceil(((today + 1) * DAY_MS - now) / 1000);
      throw await drop(1, 'quota_exceeded', 'The daily event quota is used up', untilTomorrow);
    }

    const batch = await readBatch(request, limits);
    const total = batch.events.length + batch.rejected.length;
    if (total > 1) await checkRate(total - 1);

    const process = async () => {
      const jobs = batch.events.map((event) => ({ projectId, receivedAt: now, event }));
      const overQuota = await processAll(jobs, config);
      if (overQuota === 0) return;
      fullDays.set(projectId, today);
      await countDropped(projectId, overQuota);
    };
    await inBackground(process());

    return json(
      { accepted: batch.events.length, rejected: batch.rejected },
      batch.events.length > 0 ? 202 : 400,
      INGEST_CORS,
    );
  };
}

async function readBatch(request: Request, limits: Limits): Promise<ParsedBatch> {
  let body: unknown;
  const text = await readTextWithLimit(request, limits.maxBodyBytes);
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json', 'The body is not valid JSON');
  }
  const batch = parseBatch(body);
  if (!batch) {
    throw new HttpError(
      400,
      'invalid_batch',
      'The body must be {"events": [...]} with one or more',
    );
  }
  if (batch.events.length + batch.rejected.length > limits.maxEventsPerBatch) {
    throw new HttpError(413, 'too_many_events', `Send at most ${limits.maxEventsPerBatch} events`);
  }
  return batch;
}
