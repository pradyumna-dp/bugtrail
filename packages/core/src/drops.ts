import type { StorageAdapter } from './storage.js';

export const DAY_MS = 86_400_000;
const FLUSH_INTERVAL_MS = 10_000;

/**
 * Counts events that were not stored in memory and saves the total at most every ten seconds per
 * project, so a flood does not become a flood of database writes. Counts not yet saved are lost
 * when the process ends.
 */
export function createDropCounter(save: StorageAdapter['addDropped']) {
  const projects = new Map<string, { count: number; savedAt: number }>();

  return async function countDropped(projectId: string, events: number): Promise<void> {
    const now = Date.now();
    const entry = projects.get(projectId) ?? { count: 0, savedAt: 0 };
    projects.set(projectId, entry);
    entry.count += events;
    if (now - entry.savedAt < FLUSH_INTERVAL_MS) return;

    const { count } = entry;
    entry.count = 0;
    entry.savedAt = now;
    await save(projectId, Math.floor(now / DAY_MS), count);
  };
}
