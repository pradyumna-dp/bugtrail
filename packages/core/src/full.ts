import type { Database, ResolvedConfig } from './config.js';

/** The share of maxDatabaseBytes at which whenFull acts, which leaves room for cleanup to run. */
export const FULL_AT = 0.9;
/** How long a size is trusted, so that a flood does not become a flood of queries. */
const CHECK_INTERVAL_MS = 60_000;

/** Tells whether ingest has to turn a project's events away for lack of room. */
export function createFullGate({ databases, onError, storage }: ResolvedConfig) {
  const gates = new Map(databases.map((database) => [database.name, gateOf(database, onError)]));

  return async function isStorageFull(projectId: string, now: number): Promise<boolean> {
    // Nobody has to look up the project when no database refuses anything.
    if (databases.every(({ whenFull }) => whenFull !== 'refuse')) return false;
    try {
      return (await gates.get(await storage.databaseOf(projectId))?.(now)) ?? false;
    } catch (error) {
      onError(error);
      return false;
    }
  };
}

function gateOf(
  { storage, maxDatabaseBytes, whenFull }: Database,
  onError: (error: unknown) => void,
) {
  let full = false;
  let checkedAt = Number.NEGATIVE_INFINITY;

  return async (now: number): Promise<boolean> => {
    if (whenFull !== 'refuse') return false;
    if (now - checkedAt < CHECK_INTERVAL_MS) return full;
    checkedAt = now;
    try {
      const bytes = (await storage.getDatabaseSize?.()) ?? null;
      full = bytes !== null && bytes >= maxDatabaseBytes * FULL_AT;
    } catch (error) {
      // A database that cannot say its size may still take events.
      onError(error);
    }
    return full;
  };
}
