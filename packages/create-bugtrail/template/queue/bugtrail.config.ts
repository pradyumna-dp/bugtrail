import type { D1Database, Queue, RateLimit } from '@cloudflare/workers-types';
import type { BugtrailConfig } from 'bugtrail-core';
import { cloudflareQueue } from 'bugtrail-queue-cloudflare';
import { workersRateLimiter } from 'bugtrail-runtime-workers';
import { d1Storage } from 'bugtrail-storage-d1';

/** The bindings from wrangler.toml. */
interface Env {
  DB: D1Database;
  EVENTS: Queue;
  INGEST_LIMITER: RateLimit;
}

export const config = (env: Env): BugtrailConfig => ({
  storage: d1Storage(env.DB),
  queue: cloudflareQueue(env.EVENTS),
  // Keep this the same as the limit in wrangler.toml.
  rateLimiter: workersRateLimiter(env.INGEST_LIMITER, { eventsPerMinute: 100 }),
  limits: {
    maxEventsPerDay: 5000,
    // What D1 holds: 500_000_000 on the free plan, 10_000_000_000 on the paid plan.
    maxDatabaseBytes: 500_000_000,
    // At 90% of that: 'delete-oldest' deletes the oldest events, 'refuse' turns new ones away.
    whenFull: 'delete-oldest',
  },
  retention: { eventDays: 30, issueDays: 90 },
});
