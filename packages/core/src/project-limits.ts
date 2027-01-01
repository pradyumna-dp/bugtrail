import type { ProjectLimits, StorageAdapter } from './storage.js';

const REFRESH_MS = 60_000;

/**
 * Remembers each project's own limits for a minute. A change therefore takes up to a minute to
 * apply. While the database cannot be asked, the last known limits stay.
 */
export function cachedProjectLimits(storage: StorageAdapter, onError: (error: unknown) => void) {
  const cache = new Map<string, { limits: ProjectLimits; until: number }>();

  return async function limitsOf(projectId: string): Promise<ProjectLimits> {
    const cached = cache.get(projectId);
    if (cached && cached.until > Date.now()) return cached.limits;
    // Without an answer, keeping less about people is the safe side.
    let limits = cached?.limits ?? { storeUserId: false };
    try {
      limits = (await storage.getProjectLimits(projectId)) ?? {};
    } catch (error) {
      onError(error);
    }
    cache.set(projectId, { limits, until: Date.now() + REFRESH_MS });
    return limits;
  };
}

/**
 * Whether sampling keeps an event. Decided by the event's ID, which is random, so a resent event
 * gets the same answer.
 */
export function isSampled(eventId: string, percent: number | undefined): boolean {
  return percent === undefined || Number.parseInt(eventId.slice(0, 8), 16) % 100 < percent;
}
