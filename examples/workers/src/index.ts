import type { D1Database, RateLimit } from '@cloudflare/workers-types';
import { createWorker, workersRateLimiter } from 'bugtrail-runtime-workers';
import { d1Storage } from 'bugtrail-storage-d1';

interface Env {
  DB: D1Database;
  INGEST_LIMITER: RateLimit;
}

export default createWorker((env: Env) => ({
  storage: d1Storage(env.DB),
  rateLimiter: workersRateLimiter(env.INGEST_LIMITER),
}));
