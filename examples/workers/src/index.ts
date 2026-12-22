import type { D1Database, Queue, RateLimit } from '@cloudflare/workers-types';
import { cloudflareQueue } from 'bugtrail-queue-cloudflare';
import { createWorker, workersRateLimiter } from 'bugtrail-runtime-workers';
import { d1Storage } from 'bugtrail-storage-d1';

interface Env {
  DB: D1Database;
  EVENTS: Queue;
  INGEST_LIMITER: RateLimit;
}

export default createWorker((env: Env) => ({
  storage: d1Storage(env.DB),
  queue: cloudflareQueue(env.EVENTS),
  rateLimiter: workersRateLimiter(env.INGEST_LIMITER, { eventsPerMinute: 100 }),
}));
