import { describeError, newEventId, type WebEvent } from './event.js';
import { createTransport } from './transport.js';

export interface BugtrailOptions {
  /** The Bugtrail API URL, such as https://errors.example.com. */
  url: string;
  /** A public ingest key. Never put a read key in a web page. */
  key: string;
  release?: string;
  environment?: string;
  userId?: string;
  /** Added to every event. */
  tags?: Record<string, string>;
  /** Path of the ingest endpoint, for when an ad blocker matches the default one. */
  ingestPath?: string;
}

export interface CaptureOptions {
  tags?: Record<string, string>;
}

export interface BugtrailClient {
  /** Reports an error you caught yourself. Never throws. */
  captureException(error: unknown, options?: CaptureOptions): void;
  setUser(userId: string | null): void;
  /**
   * Resolves once every captured event was sent or dropped, or after the timeout, which is five
   * seconds by default. Events still waiting are sent later if the page stays open.
   */
  flush(timeoutMs?: number): Promise<void>;
  /** Stops listening for uncaught errors. */
  close(): void;
}

/** Starts reporting uncaught errors and unhandled promise rejections from this page. */
export function init(options: BugtrailOptions): BugtrailClient {
  const { url, key, ingestPath = '/api/v1/events' } = options;
  const transport = createTransport(url.replace(/\/+$/, '') + ingestPath, key);
  const seen = new WeakSet<object>();
  let userId = options.userId;

  function capture(
    thrown: unknown,
    fallbackType: string,
    extra: { tags?: Record<string, string>; context?: WebEvent['context'] } = {},
  ) {
    // Reporting an error must never cause another one in the app.
    try {
      // An error that is captured and then rethrown reaches us twice.
      if (typeof thrown === 'object' && thrown !== null) {
        if (seen.has(thrown)) return;
        seen.add(thrown);
      }
      const tags = { ...options.tags, ...extra.tags };
      transport.send({
        eventId: newEventId(),
        timestamp: new Date().toISOString(),
        platform: 'web',
        ...(options.release && { release: options.release }),
        ...(options.environment && { environment: options.environment }),
        ...(userId && { userId }),
        error: describeError(thrown, fallbackType),
        context: { url: location.href, userAgent: navigator.userAgent, ...extra.context },
        ...(Object.keys(tags).length > 0 && { tags }),
      });
    } catch {
      // Nothing useful can be done here.
    }
  }

  const onError = (event: ErrorEvent) => {
    // Some browsers give no error object, and scripts from other origins hide it.
    if (event.error !== null && event.error !== undefined) {
      capture(event.error, 'Error');
    } else {
      capture(event.message || 'Unknown error', 'Error', {
        ...(event.filename && { context: { source: `${event.filename}:${event.lineno}` } }),
      });
    }
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    capture(event.reason, 'UnhandledRejection');
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  return {
    captureException: (error, extra) => capture(error, 'Error', extra),
    setUser(id) {
      userId = id ?? undefined;
    },
    flush: (timeoutMs = 5000) => transport.idle(timeoutMs),
    close() {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    },
  };
}
