import {
  type CaptureOptions,
  type Context,
  createReporter,
  type ReporterOptions,
  type ReporterSetup,
} from 'bugtrail-sdk-core';

export interface BugtrailOptions extends ReporterOptions {
  userId?: string;
  /**
   * A random ID kept in this browser and sent with each event, so that someone's events can be
   * found and deleted without a user ID. On unless false.
   */
  installId?: boolean;
  /** Path of the ingest endpoint, for when an ad blocker matches the default one. */
  ingestPath?: string;
}

export interface BugtrailClient {
  /** Reports an error you caught yourself. Never throws. */
  captureException(error: unknown, options?: CaptureOptions): void;
  setUser(userId: string | null): void;
  /** The random ID sent with this browser's events, or null when there is none. */
  getInstallId(): string | null;
  /**
   * Resolves once every captured event was sent or dropped, or after the timeout, which is five
   * seconds by default. Events still waiting are sent later if the page stays open.
   */
  flush(timeoutMs?: number): Promise<void>;
  /** Stops listening for uncaught errors. */
  close(): void;
}

/** Set by the plugin in vite.ts. */
type MapFrames = ReturnType<NonNullable<ReporterSetup['mapFrames']>>;

const INSTALL_ID_KEY = 'bugtrail.installId';

/** Null where the browser keeps nothing, such as with storage switched off. */
function readInstallId(wanted: boolean): string | null {
  try {
    if (!wanted) {
      localStorage.removeItem(INSTALL_ID_KEY);
      return null;
    }
    let id = localStorage.getItem(INSTALL_ID_KEY);
    if (!id) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(INSTALL_ID_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

/** Starts reporting uncaught errors and unhandled promise rejections from this page. */
export function init(options: BugtrailOptions): BugtrailClient {
  let userId = options.userId;
  const installId = readInstallId(options.installId !== false);
  const reporter = createReporter(options, {
    platform: 'web',
    patient: true,
    keepalive: true,
    offline: () =>
      navigator.onLine === false
        ? new Promise((resolve) =>
            window.addEventListener('online', () => resolve(), { once: true }),
          )
        : undefined,
    ingestPath: options.ingestPath,
    context: (): Context => ({ url: location.href, userAgent: navigator.userAgent }),
    userId: () => userId,
    installId: () => installId ?? undefined,
    mapFrames: () => (globalThis as { __BUGTRAIL_DEV__?: MapFrames }).__BUGTRAIL_DEV__,
  });

  const onError = (event: ErrorEvent) => {
    // Some browsers give no error object, and scripts from other origins hide it.
    if (event.error !== null && event.error !== undefined) reporter.capture(event.error);
    else {
      reporter.capture(event.message || 'Unknown error', {
        ...(event.filename && { context: { source: `${event.filename}:${event.lineno}` } }),
      });
    }
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    reporter.capture(event.reason, { fallbackType: 'UnhandledRejection' });
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  return {
    captureException: (error, extra) => reporter.capture(error, extra),
    setUser(id) {
      userId = id ?? undefined;
    },
    getInstallId: () => installId,
    flush: (timeoutMs) => reporter.flush(timeoutMs),
    close() {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    },
  };
}
