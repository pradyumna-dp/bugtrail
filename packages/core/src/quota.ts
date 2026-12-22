import { DAY_MS } from './drops.js';
import type { StorageAdapter } from './storage.js';

const REFRESH_MS = 60_000;

/**
 * Remembers which projects used up today's quota, so their events are refused without queueing
 * them. Storage enforces the quota itself; this may be up to a minute behind it.
 */
export function createQuotaGate(
  storage: StorageAdapter,
  maxEventsPerDay: number,
  onError: (error: unknown) => void,
) {
  const projects = new Map<string, { day: number; full: boolean; checkedAt: number }>();

  return {
    async isFull(projectId: string, now: number): Promise<boolean> {
      const day = Math.floor(now / DAY_MS);
      const known = projects.get(projectId);
      if (known?.day === day && now - known.checkedAt < REFRESH_MS) return known.full;
      let full = known?.day === day && known.full;
      try {
        full = (await storage.getUsage(projectId, day)).stored >= maxEventsPerDay;
      } catch (error) {
        onError(error);
      }
      projects.set(projectId, { day, full, checkedAt: now });
      return full;
    },
    markFull(projectId: string, day: number): void {
      projects.set(projectId, { day, full: true, checkedAt: Date.now() });
    },
  };
}
