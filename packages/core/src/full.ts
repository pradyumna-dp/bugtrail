import type { ResolvedConfig } from './config.js';
import type { StorageAdapter } from './storage.js';

/** The share of maxDatabaseBytes at which whenFull acts, which leaves room for cleanup to run. */
export const FULL_AT = 0.9;
/** How long a size is trusted, so that a flood does not become a flood of queries. */
const CHECK_INTERVAL_MS = 60_000;

/** Tells whether ingest has to turn events away for lack of room. */
export function createFullGate(
  storage: StorageAdapter,
  limits: ResolvedConfig['limits'],
  onError: (error: unknown) => void,
) {
  let full = false;
  let checkedAt = Number.NEGATIVE_INFINITY;

  return async function isStorageFull(now: number): Promise<boolean> {
    if (limits.whenFull !== 'refuse') return false;
    if (now - checkedAt < CHECK_INTERVAL_MS) return full;
    checkedAt = now;
    try {
      const bytes = (await storage.getDatabaseSize?.()) ?? null;
      full = bytes !== null && bytes >= limits.maxDatabaseBytes * FULL_AT;
    } catch (error) {
      // A database that cannot say its size may still take events.
      onError(error);
    }
    return full;
  };
}
