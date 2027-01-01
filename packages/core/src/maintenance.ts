import { createAlerts } from './alerts.js';
import type { Database, ResolvedConfig } from './config.js';
import { DAY_MS } from './drops.js';
import { FULL_AT } from './full.js';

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
  /** False when data is left for the next run to delete. */
  complete: boolean;
  /** Events among `events` that were deleted early, to make room. Left out when there were none. */
  forSpace?: number;
  /** Names of databases that could not be cleaned up. Left out when there were none. */
  failed?: string[];
}

/** Deletes data that is past its retention period, in every database, and notes when it did. */
export async function runMaintenance(config: ResolvedConfig): Promise<MaintenanceResult> {
  const { databases, onError, retention, storage } = config;
  const now = Date.now();
  await createAlerts(config).sendHeld().catch(onError);
  const batches = Math.floor(MAX_BATCHES / databases.length);
  let result: MaintenanceResult = { events: 0, issues: 0, complete: true };
  for (const database of databases) {
    try {
      // An extra database can be behind, or away. The others are cleaned up all the same.
      if (database.name !== null) await database.storage.checkSchema();
      result = add(result, await deleteExpiredData(database, retention, now, batches));
      if (new Date(now).getUTCHours() === COUNTS_HOUR) {
        const before = Math.floor((now - retention.issueDays * DAY_MS) / HOUR_MS);
        await database.storage.deleteOldCounts(before);
      }
    } catch (error) {
      if (database.name === null) throw error;
      onError(error);
      result = { ...result, complete: false, failed: [...(result.failed ?? []), database.name] };
    }
  }
  await storage.setMeta(
    LAST_MAINTENANCE,
    JSON.stringify({ at: new Date(now).toISOString(), ...result }),
  );
  return result;
}

const add = (a: MaintenanceResult, b: MaintenanceResult): MaintenanceResult => {
  const forSpace = (a.forSpace ?? 0) + (b.forSpace ?? 0);
  return {
    ...a,
    events: a.events + b.events,
    issues: a.issues + b.issues,
    complete: a.complete && b.complete,
    ...(forSpace > 0 && { forSpace }),
  };
};

async function deleteExpiredData(
  database: Database,
  retention: ResolvedConfig['retention'],
  now: number,
  maxBatches: number,
): Promise<MaintenanceResult> {
  const request = {
    now,
    eventsBefore: now - retention.eventDays * DAY_MS,
    issuesBefore: now - retention.issueDays * DAY_MS,
    limit: BATCH_SIZE,
  };
  const total = { events: 0, issues: 0 };
  let batches = 0;
  let expired = false;
  while (!expired && batches < maxBatches) {
    const deleted = await database.storage.deleteExpired(request);
    batches += 1;
    total.events += deleted.events;
    total.issues += deleted.issues;
    expired = deleted.events < BATCH_SIZE && deleted.issues < BATCH_SIZE;
  }
  if (!expired) return { ...total, complete: false };

  const room = await makeRoom(database, maxBatches - batches);
  if (room.events === 0) return { ...total, complete: room.complete };
  return {
    events: total.events + room.events,
    issues: total.issues,
    complete: room.complete,
    forSpace: room.events,
  };
}

/** With `delete-oldest`, deletes events until the database is below the size it acts at. */
async function makeRoom({ maxDatabaseBytes, storage, whenFull }: Database, batches: number) {
  let events = 0;
  if (whenFull !== 'delete-oldest' || !storage.deleteOldestEvents) {
    return { events, complete: true };
  }
  const full = maxDatabaseBytes * FULL_AT;
  let bytes = (await storage.getDatabaseSize?.()) ?? null;
  while (bytes !== null && bytes >= full) {
    if (batches <= 0) return { events, complete: false };
    batches -= 1;
    const deleted = await storage.deleteOldestEvents(BATCH_SIZE);
    events += deleted.events;
    // When deleting frees nothing, carrying on would only empty the database.
    if (deleted.events === 0 || deleted.bytes === null || deleted.bytes >= bytes) break;
    bytes = deleted.bytes;
  }
  return { events, complete: true };
}
