import { pathToFileURL } from 'node:url';
import {
  type CaptureOptions,
  type Context,
  createReporter,
  FLUSH_MS,
  type ReporterOptions,
} from 'bugtrail-sdk-core';

export type { CaptureOptions, SdkEvent } from 'bugtrail-sdk-core';

export interface BugtrailOptions extends ReporterOptions {
  /**
   * Reports errors that nothing caught, then ends the process with code 1, as Node does by itself.
   * True by default.
   */
  uncaught?: boolean;
}

/** The parts of a request that are reported. Node, Express, Fastify and Koa requests all fit. */
export interface RequestLike {
  method?: string | undefined;
  url?: string | undefined;
  /** Express keeps the full path here when a router changes `url`. */
  originalUrl?: string | undefined;
}

export interface NodeCaptureOptions extends CaptureOptions {
  /** Adds the method and path. The query is left out, because it often holds private data. */
  request?: RequestLike;
}

export interface BugtrailClient {
  /** Reports an error you caught yourself. Never throws. */
  captureException(error: unknown, options?: NodeCaptureOptions): void;
  /**
   * Resolves once every captured event was sent or dropped, or after the timeout, which is five
   * seconds by default. Await it before `process.exit()` and at the end of a serverless function.
   */
  flush(timeoutMs?: number): Promise<void>;
  /** Stops listening for uncaught errors. */
  close(): void;
}

const EXIT_FLUSH_MS = 2000;

/** Starts reporting errors from this process. Call it once, before the rest of your app loads. */
export function init(options: BugtrailOptions): BugtrailClient {
  const runtime = `node ${process.versions.node}`;
  const reporter = createReporter(options, {
    platform: 'node',
    patient: true,
    context: (): Context => ({ runtime, os: process.platform }),
    fileName: relativeTo(process.cwd()),
  });

  let exiting = false;
  // Without a listener for rejections, Node turns an unhandled one into an uncaught exception, so
  // this sees both.
  const onUncaught = (error: unknown, origin: string) => {
    reporter.capture(error, {
      fallbackType: origin === 'unhandledRejection' ? 'UnhandledRejection' : 'Error',
      context: { uncaught: true },
    });
    // Another listener means the app decides for itself whether to go on.
    if (exiting || process.listenerCount('uncaughtException') > 1) return;
    exiting = true;
    console.error(error);
    void reporter.flush(EXIT_FLUSH_MS).finally(() => process.exit(1));
  };
  if (options.uncaught !== false) process.on('uncaughtException', onUncaught);

  return {
    captureException(error, { request, ...extra } = {}) {
      reporter.capture(error, {
        ...extra,
        ...(request && { context: { ...describeRequest(request), ...extra.context } }),
      });
    },
    flush: (timeoutMs = FLUSH_MS) => reporter.flush(timeoutMs),
    close() {
      process.off('uncaughtException', onUncaught);
    },
  };
}

/**
 * Names files from the app's folder, such as "src/orders.ts". Full paths often hold a user name, and
 * would give one error a separate issue on every machine. A dependency outside the folder is named
 * from its `node_modules`.
 */
function relativeTo(folder: string) {
  const comparable = (path: string) => (process.platform === 'win32' ? path.toLowerCase() : path);
  // ES modules name their files as URLs, and CommonJS as paths.
  const roots = [folder, pathToFileURL(folder).href].map(
    (root) => `${root.replaceAll('\\', '/').replace(/\/$/, '')}/`,
  );
  return (file: string): string => {
    const path = file.replaceAll('\\', '/');
    const root = roots.find((root) => comparable(path).startsWith(comparable(root)));
    if (root) return path.slice(root.length);
    const dependency = path.indexOf('/node_modules/');
    return dependency === -1 ? file : path.slice(dependency + 1);
  };
}

function describeRequest({ method, originalUrl, url }: RequestLike): Context {
  const path = (originalUrl ?? url)?.replace(/[?#].*$/, '');
  return { ...(method && { method }), ...(path && { path }) };
}

/** Reads the status an error asks for, the way Express, Koa and Fastify do. */
function statusOf(error: unknown): number {
  if (typeof error !== 'object' || error === null) return 500;
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  const asked = status ?? statusCode;
  return typeof asked === 'number' ? asked : 500;
}

/**
 * Middleware for Express that reports errors from your routes and passes them on. Add it after the
 * routes and before your own error handler. Errors with a status below 500, such as "not found", are
 * the caller's mistake and are not reported.
 */
export function expressErrorHandler(client: BugtrailClient) {
  // Express only takes a function with four parameters for an error handler.
  return (
    error: unknown,
    request: RequestLike,
    _response: unknown,
    next: (error: unknown) => void,
  ): void => {
    if (statusOf(error) >= 500) client.captureException(error, { request });
    next(error);
  };
}
