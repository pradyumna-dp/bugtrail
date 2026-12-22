import type { SdkEvent } from './event.js';
import { type Context, describeCause, describeError, newEventId, type Platform } from './event.js';
import { createTransport, type TransportOptions } from './transport.js';

/** Options that every SDK has. */
export interface ReporterOptions {
  /** The Bugtrail API URL, such as https://errors.example.com. */
  url: string;
  /** An ingest key. Never use a read key here. */
  key: string;
  /** The version of your app, such as "2.4.1". Needed to notice errors that come back. */
  release?: string;
  /** Such as "production" or "staging". */
  environment?: string;
  /** Added to every event. */
  tags?: Record<string, string>;
  /**
   * Sees every event before it is sent. Return it, changed or not, or null to drop it. The server
   * removes emails, tokens and card numbers too, but only after they have left your app.
   */
  beforeSend?: (event: SdkEvent) => SdkEvent | null;
}

export interface CaptureOptions {
  tags?: Record<string, string>;
  /** Facts about what happened, such as `{ orderId: 'A17', items: 3 }`. */
  context?: Context;
  /** Who was affected. An ID says enough; avoid names and emails. */
  userId?: string;
}

export interface Reporter {
  /** Never throws. `fallbackType` names a thrown value that is not an Error. */
  capture(thrown: unknown, options?: CaptureOptions & { fallbackType?: string }): void;
  flush(timeoutMs?: number): Promise<void>;
}

export interface ReporterSetup extends TransportOptions {
  platform: Platform;
  ingestPath?: string | undefined;
  /** Read for every event, so it can change. */
  context: () => Context;
  userId?: () => string | undefined;
}

export const FLUSH_MS = 5000;

export function createReporter(options: ReporterOptions, setup: ReporterSetup): Reporter {
  const { url, key } = options;
  const endpoint = url.replace(/\/+$/, '') + (setup.ingestPath ?? '/api/v1/events');
  const transport = createTransport(endpoint, key, setup);
  const seen = new WeakSet<object>();

  return {
    capture(thrown, extra = {}) {
      // Reporting an error must never cause another one in the app.
      try {
        // An error that is captured and then rethrown reaches us twice.
        if (typeof thrown === 'object' && thrown !== null) {
          if (seen.has(thrown)) return;
          seen.add(thrown);
        }
        const tags = { ...options.tags, ...extra.tags };
        const userId = extra.userId ?? setup.userId?.();
        const cause = describeCause(thrown);
        const event: SdkEvent = {
          eventId: newEventId(),
          timestamp: new Date().toISOString(),
          platform: setup.platform,
          ...(options.release && { release: options.release }),
          ...(options.environment && { environment: options.environment }),
          ...(userId && { userId }),
          error: describeError(thrown, extra.fallbackType ?? 'Error'),
          context: { ...setup.context(), ...(cause && { cause }), ...extra.context },
          ...(Object.keys(tags).length > 0 && { tags }),
        };
        const kept = options.beforeSend ? options.beforeSend(event) : event;
        if (kept) transport.send(kept);
      } catch {
        // Nothing useful can be done here.
      }
    },
    flush: (timeoutMs = FLUSH_MS) => transport.idle(timeoutMs),
  };
}
