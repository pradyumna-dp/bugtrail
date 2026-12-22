/** Limits how many events one ingest key may send in a short period. */
export interface RateLimiter {
  /** Counts events against a key. Returns false when the key is over its limit. */
  take(keyId: string, events: number): Promise<boolean>;
}

const MINUTE_MS = 60_000;

/**
 * Counts in this process only, so several processes or Workers isolates each allow the full rate.
 * Use the platform's own limiter where there is one.
 */
export function memoryRateLimiter(options: { eventsPerMinute: number }): RateLimiter {
  let minute = 0;
  const counts = new Map<string, number>();
  return {
    async take(keyId, events) {
      const now = Math.floor(Date.now() / MINUTE_MS);
      if (now !== minute) {
        minute = now;
        counts.clear();
      }
      const used = counts.get(keyId) ?? 0;
      if (used >= options.eventsPerMinute) return false;
      counts.set(keyId, used + events);
      return true;
    },
  };
}
