import type { D1Database } from '@cloudflare/workers-types';
import { createWorker } from 'bugtrail-runtime-workers';
import { d1Storage } from 'bugtrail-storage-d1';

export default createWorker((env: { DB: D1Database }) => ({ storage: d1Storage(env.DB) }));
