import type { D1Database, RateLimit } from '@cloudflare/workers-types';
import type { BugtrailConfig } from 'bugtrail-core';
import { workersRateLimiter } from 'bugtrail-runtime-workers';
import { d1Storage } from 'bugtrail-storage-d1';

/** The bindings from wrangler.toml. */
interface Env {
  DB: D1Database;
  INGEST_LIMITER: RateLimit;
}

export const config = (env: Env): BugtrailConfig => ({
  storage: d1Storage(env.DB),
  // The limit itself is in wrangler.toml.
  rateLimiter: workersRateLimiter(env.INGEST_LIMITER),
  limits: { maxEventsPerDay: 5000 },
  retention: { eventDays: 30, issueDays: 90 },
});
