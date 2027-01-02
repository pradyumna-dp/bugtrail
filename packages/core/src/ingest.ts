import { type AlertRequest, createAlerts } from './alerts.js';
import { authenticate, cachedKeyLookup } from './auth.js';
import type { Limits, ResolvedConfig } from './config.js';
import { createDropCounter, DAY_MS } from './drops.js';
import { type BugtrailEvent, type ParsedBatch, type Platform, parseBatch } from './event.js';
import { createFullGate } from './full.js';
import type { HandlerContext } from './handler.js';
import { HttpError, json, readTextWithLimit } from './http.js';
import { otlpResponse, readOtlp, type Signal } from './otlp.js';
import { isEventJob, processEvent } from './process.js';
import { cachedProjectLimits, isSampled } from './project-limits.js';
import type { EventJob } from './queue.js';
import { createQuotaGate } from './quota.js';
import { scrubEvent } from './scrub.js';
import type { RecordEventResult } from './storage.js';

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
      'access-control-allow-headers': `content-type, content-encoding, ${INGEST_KEY_HEADER}`,
      'access-control-max-age': '86400',
    },
  });
}

export interface Pipeline {
  ingest(request: Request, context: HandlerContext): Promise<Response>;
  /** The same for a request of OpenTelemetry. */
  ingestOtlp(request: Request, signal: Signal, context: HandlerContext): Promise<Response>;
  /** Processes one queued job. Rejects when it should be tried again. */
  processJob(job: unknown): Promise<void>;
}

/** The most that one report may add, because anyone with the public key can send one. */
const MAX_LOST = 10_000;

/** Where an IP address belongs to a person. From a server, it is only the server's own. */
const PERSONAL = new Set<Platform>(['web', 'android', 'ios', 'desktop']);

/** Creates the way from ingest to storage, with the state it keeps between requests. */
export function createPipeline(config: ResolvedConfig): Pipeline {
  const { limits, onError, queue, rateLimiter, storage } = config;
  const alerts = createAlerts(config);
  const findKey = cachedKeyLookup(storage, onError);
  const countDropped = createDropCounter((...args) => storage.addDropped(...args));
  const countSampled = createDropCounter((...args) => storage.addSampled(...args));
  const projectLimits = cachedProjectLimits(storage, onError);
  const quota = createQuotaGate(storage, onError);
  const dailyLimit = async (projectId: string) =>
    (await projectLimits(projectId)).maxEventsPerDay ?? limits.maxEventsPerDay;
  const isStorageFull = createFullGate(config);

  /** Failures not saved yet. They can only be saved once the database works again. */
  let failures = 0;

  /** Returns the alert to send, because sending can take longer than storing. */
  async function process(job: EventJob): Promise<AlertRequest | null> {
    let result: RecordEventResult;
    let alert: AlertRequest | null;
    try {
      ({ result, alert } = await processEvent(job, config, await dailyLimit(job.projectId)));
    } catch (error) {
      failures += 1;
      throw error;
    }
    if (failures > 0) {
      const count = failures;
      failures = 0;
      await storage.addFailures(Math.floor(Date.now() / 3_600_000), count).catch(onError);
    }
    if (result === 'over_quota') quota.markFull(job.projectId, Math.floor(job.receivedAt / DAY_MS));
    if (result === 'over_quota' || result === 'over_repeat_quota') {
      // Only a statistic: failing to save it must not send the job round again.
      await countDropped(job.projectId, 1).catch(onError);
    }
    return alert;
  }

  /** An alert that fails must not make the queue store the event again. */
  const notify = (alert: AlertRequest) => alerts.notify(alert).catch(onError);

  /** One failure does not stop the rest. Returns how many failed, and the alerts to send. */
  async function store(jobs: EventJob[]) {
    const waiting: AlertRequest[] = [];
    let failed = 0;
    for (const job of jobs) {
      try {
        const alert = await process(job);
        if (alert) waiting.push(alert);
      } catch (error) {
        failed += 1;
        onError(error);
      }
    }
    return { failed, waiting };
  }
  const notifyAll = (waiting: AlertRequest[]) => Promise.all(waiting.map(notify));

  /** Checks the key and the limits that come before the body, and returns what takes the events in. */
  async function admit(request: Request, context: HandlerContext) {
    const key = await authenticate(findKey, request.headers.get(INGEST_KEY_HEADER), 'ingest');
    const [projectId] = key.projectIds;
    if (!projectId) throw new HttpError(401, 'invalid_key', 'A valid ingest key is required');

    if (key.allowedOrigins && !key.allowedOrigins.includes(request.headers.get('origin') ?? '')) {
      throw new HttpError(403, 'origin_not_allowed', 'This key may not be used from this origin');
    }

    /** Runs work after the response where the runtime can, and before it elsewhere. */
    const inBackground = async (work: Promise<unknown>) => {
      const safe = work.catch(onError);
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
        onError(error);
      }
      if (!allowed) throw await drop(events, 'rate_limited', 'Too many events; slow down', 60);
    };

    // The first event is counted before the body is read, so a flood costs as little as possible.
    await checkRate(1);
    const receivedAt = Date.now();
    if (await quota.isFull(projectId, receivedAt, await dailyLimit(projectId))) {
      const untilTomorrow = Math.ceil((DAY_MS - (receivedAt % DAY_MS)) / 1000);
      throw await drop(1, 'quota_exceeded', 'The daily event quota is used up', untilTomorrow);
    }
    // 429, because SDKs wait as long as it asks instead of trying again at once.
    if (await isStorageFull(projectId, receivedAt)) {
      throw await drop(1, 'storage_full', 'The database is full', 3600);
    }

    return async ({ events, rejected, dropped }: ParsedBatch) => {
      const total = events.length + rejected.length;
      if (total > 1) await checkRate(total - 1);

      const { samplePercent, storeUserId, storeIp } = await projectLimits(projectId);
      const ip = storeIp ? context.clientIp : undefined;
      const jobs: EventJob[] = [];
      let sampled = 0;
      for (const { index, event } of events) {
        const app = event.context?.app;
        // The Android SDK names the app in every event. It can be faked, so this stops only misuse
        // by accident or without effort; the rate limit and quota are what stop a flood.
        const result =
          key.allowedApps && !(typeof app === 'string' && key.allowedApps.includes(app))
            ? 'comes from an app this key is not for'
            : prepare(event, storeUserId !== false);
        if (typeof result === 'string') rejected.push({ index, problems: [result] });
        else if (!isSampled(result.eventId, samplePercent)) sampled += 1;
        else {
          const kept = ip && PERSONAL.has(result.platform) ? { ...result, ip } : result;
          jobs.push({ version: 1, projectId, receivedAt, event: kept });
        }
      }
      if (sampled > 0) await inBackground(countSampled(projectId, sampled));
      if (jobs.length > 0 && !queue) {
        await inBackground(store(jobs).then(({ waiting }) => notifyAll(waiting)));
      } else if (jobs.length > 0 && !(await enqueue(jobs))) {
        // The queue can be in the database that is away. So only accept what is stored: on a 503 the SDK
        // sends the batch again, and events that are stored already do not count twice.
        const { failed, waiting } = await store(jobs);
        await inBackground(notifyAll(waiting));
        if (failed > 0) {
          throw new HttpError(503, 'not_stored', 'Could not store the events; send them again');
        }
      }

      const platform = events[0]?.event.platform;
      if (dropped && platform) {
        const count = Math.min(dropped.count, MAX_LOST);
        // The clock of a device can be wrong.
        const since = Math.min(receivedAt, Math.max(dropped.since, receivedAt - 30 * DAY_MS));
        await inBackground(storage.addLost(projectId, Math.floor(since / DAY_MS), platform, count));
      }
      // A sampled event counts as accepted, so that no SDK sends it again.
      return { accepted: jobs.length + sampled, rejected };
    };
  }

  async function ingest(request: Request, context: HandlerContext): Promise<Response> {
    const take = await admit(request, context);
    const { accepted, rejected } = await take(await readBatch(request, limits));
    return json({ accepted, rejected }, accepted > 0 ? 202 : 400, INGEST_CORS);
  }

  async function ingestOtlp(request: Request, signal: Signal, context: HandlerContext) {
    const take = await admit(request, context);
    const found = await readOtlp(request, signal, limits.maxOtlpBodyBytes);
    const kept = found.slice(0, limits.maxOtlpErrorsPerBatch);
    const batch = kept.length > 0 ? parseBatch({ events: kept }) : null;
    const { rejected } = batch ? await take(batch) : { rejected: [] };
    const tooMany = found.length - kept.length;
    const problem = rejected[0]?.problems[0];
    const words = [
      ...(problem ? [`An error was refused: ${problem}`] : []),
      ...(tooMany > 0 ? [`Send at most ${limits.maxOtlpErrorsPerBatch} errors at once`] : []),
    ].join('. ');
    return otlpResponse(request, rejected.length + tooMany, words || undefined, INGEST_CORS);
  }

  /**
   * Scrubs an event before it is queued, so private data never waits in a queue. Returns a problem
   * instead when the event cannot be accepted.
   */
  function prepare(event: BugtrailEvent, keepsUserId: boolean): BugtrailEvent | string {
    let scrubbed: BugtrailEvent;
    try {
      const { userId, ...rest } = event;
      scrubbed = scrubEvent(
        keepsUserId && userId !== undefined ? { ...rest, userId } : rest,
        limits,
        config.scrubRules,
      );
    } catch (error) {
      // A broken team rule must not let an unscrubbed event through.
      onError(error);
      return 'could not be scrubbed; see the server log';
    }
    const bytes = new TextEncoder().encode(JSON.stringify(scrubbed)).byteLength;
    return bytes > limits.maxEventBytes
      ? `is ${bytes} bytes; the limit is ${limits.maxEventBytes}`
      : scrubbed;
  }

  /** Returns false when the queue did not take the jobs. */
  async function enqueue(jobs: EventJob[]): Promise<boolean> {
    if (!queue) return false;
    try {
      await queue.send(jobs);
      return true;
    } catch (error) {
      onError(error);
      return false;
    }
  }

  return {
    ingest,
    ingestOtlp,
    async processJob(job) {
      if (!isEventJob(job))
        throw new Error('This is not a Bugtrail job, or it is from a newer version');
      const alert = await process(job);
      if (alert) await notify(alert);
    },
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
