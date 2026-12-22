import type { ResolvedConfig } from './config.js';
import { DAY_MS } from './drops.js';

// Small batches keep each transaction short, because D1 answers nothing else while one runs. The
// number of batches stays under the 50 queries a Worker may make on Cloudflare's free plan.
const BATCH_SIZE = 1000;
const MAX_BATCHES = 40;
const HOUR_MS = 3_600_000;
/** The hour, in UTC, whose run also clears old chart data. */
const COUNTS_HOUR = 3;

/** Where the result of the last run is kept, for the health page. */
export const LAST_MAINTENANCE = 'last_maintenance';

export interface MaintenanceResult {
  events: number;
  issues: number;
  /** False when old data is left for the next run. */
  complete: boolean;
}

/** Deletes data that is past its retention period, and notes when it did. */
export async function runMaintenance(config: ResolvedConfig): Promise<MaintenanceResult> {
  const { retention, storage } = config;
  const now = Date.now();
  const result = await deleteExpiredData(config, now);
  if (new Date(now).getUTCHours() === COUNTS_HOUR) {
    await storage.deleteOldCounts(Math.floor((now - retention.issueDays * DAY_MS) / HOUR_MS));
  }
  await storage.setMeta(
    LAST_MAINTENANCE,
    JSON.stringify({ at: new Date(now).toISOString(), ...result }),
  );
  return result;
}

async function deleteExpiredData(config: ResolvedConfig, now: number): Promise<MaintenanceResult> {
  const { retention, storage } = config;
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
