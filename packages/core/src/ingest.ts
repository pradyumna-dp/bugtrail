import { authenticate } from './auth.js';
import type { ResolvedConfig } from './config.js';
import { parseBatch } from './event.js';
import type { HandlerContext } from './handler.js';
import { HttpError, json, readTextWithLimit } from './http.js';
import { processAll } from './process.js';

export const INGEST_KEY_HEADER = 'x-bugtrail-key';

/**
 * Any page may read an ingest response: it holds nothing private, and without this the SDK could
 * not tell a rejected key from a network failure. The key's origin list is enforced on the POST.
 */
export const INGEST_CORS = { 'access-control-allow-origin': '*' };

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

export async function ingestEvents(
  request: Request,
  config: ResolvedConfig,
  context: HandlerContext,
): Promise<Response> {
  const { limits, storage } = config;
  const key = await authenticate(storage, request.headers.get(INGEST_KEY_HEADER), 'ingest');
  const [projectId] = key.projectIds;
  if (!projectId) throw new HttpError(401, 'invalid_key', 'A valid ingest key is required');

  if (key.allowedOrigins && !key.allowedOrigins.includes(request.headers.get('origin') ?? '')) {
    throw new HttpError(403, 'origin_not_allowed', 'This key may not be used from this origin');
  }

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
  const total = batch.events.length + batch.rejected.length;
  if (total > limits.maxEventsPerBatch) {
    throw new HttpError(413, 'too_many_events', `Send at most ${limits.maxEventsPerBatch} events`);
  }

  const receivedAt = Date.now();
  const jobs = batch.events.map((event) => ({ projectId, receivedAt, event }));
  const work = processAll(jobs, config);
  if (context.waitUntil) context.waitUntil(work);
  else await work;

  return json(
    { accepted: batch.events.length, rejected: batch.rejected },
    batch.events.length > 0 ? 202 : 400,
    INGEST_CORS,
  );
}
