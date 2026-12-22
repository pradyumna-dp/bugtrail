import type { ResolvedConfig } from './config.js';
import { DAY_MS } from './drops.js';

// Small batches keep each transaction short, because D1 answers nothing else while one runs. The
// number of batches stays under the 50 queries a Worker may make on Cloudflare's free plan.
const BATCH_SIZE = 1000;
const MAX_BATCHES = 40;

export interface MaintenanceResult {
  events: number;
  issues: number;
  /** False when old data is left for the next run. */
  complete: boolean;
}

/** Deletes data that is past its retention period. */
export async function deleteExpiredData(config: ResolvedConfig): Promise<MaintenanceResult> {
  const { retention, storage } = config;
  const now = Date.now();
  const request = {
    eventsBefore: now - retention.eventDays * DAY_MS,
    issuesBefore: now - retention.issueDays * DAY_MS,
    limit: BATCH_SIZE,
  };
  const total = { events: 0, issues: 0 };
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const deleted = await storage.deleteExpired(request);
    total.events += deleted.events;
    total.issues += deleted.issues;
    if (deleted.events < BATCH_SIZE && deleted.issues < BATCH_SIZE) {
      return { ...total, complete: true };
    }
  }
  return { ...total, complete: false };
}
