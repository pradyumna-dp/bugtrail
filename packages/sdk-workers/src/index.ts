import type { ExecutionContext, ExportedHandler } from '@cloudflare/workers-types';
import {
  type CaptureOptions,
  type Context,
  createReporter,
  type ReporterOptions,
} from 'bugtrail-sdk-core';

export type { CaptureOptions, SdkEvent } from 'bugtrail-sdk-core';

export interface BugtrailOptions extends ReporterOptions {
  /**
   * A service binding to the Worker that runs Bugtrail. Needed when both Workers are on the same
   * workers.dev subdomain or zone, because Cloudflare blocks ordinary requests between them.
   */
  service?: { fetch: unknown };
}

export interface BugtrailClient {
  /** Reports an error you caught yourself. Never throws, and does not delay the response. */
  captureException(error: unknown, options?: CaptureOptions): void;
}

/** The part of an ExecutionContext, or of a Durable Object's state, that is needed. */
export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

/** Long enough for one retry, and well within the 30 seconds a Worker may stay up afterwards. */
const FLUSH_MS = 10_000;

/**
 * A client for one invocation. Workers cannot share connections between requests, so make one for
 * each. `withBugtrail` does that for you; use this in a Durable Object or a Workflow.
 */
export function createClient(
  options: BugtrailOptions,
  waitUntil: WaitUntil,
  context: Context = {},
): BugtrailClient {
  const service = options.service as { fetch: typeof fetch } | undefined;
  const reporter = createReporter(options, {
    platform: 'node',
    patient: false,
    context: () => ({ runtime: 'cloudflare-workers', ...context }),
    ...(service && { fetch: (url, init) => service.fetch(url, init) }),
  });
  return {
    captureException(error, extra) {
      reporter.capture(error, extra);
      waitUntil.waitUntil(reporter.flush(FLUSH_MS));
    },
  };
}

const clients = new WeakMap<object, BugtrailClient>();

/** The client of the current invocation, for errors you catch yourself. */
export function bugtrail(context: object): BugtrailClient {
  const client = clients.get(context);
  if (!client) throw new Error('bugtrail(ctx) only works inside a handler wrapped by withBugtrail');
  return client;
}

type Handler = (event: never, env: never, context: ExecutionContext) => unknown;

/** What an invocation is about, by the name of its handler. */
const DESCRIBE: Record<string, (event: never) => Context> = {
  // The query is left out, because it often holds private data.
  fetch: ({ method, url }: { method: string; url: string }) => ({
    method,
    url: url.replace(/[?#].*$/, ''),
  }),
  scheduled: ({ cron }: { cron: string }) => ({ cron }),
  queue: ({ queue }: { queue: string }) => ({ queue }),
};

/**
 * Wraps a Worker's handlers, so that whatever they throw is reported and then thrown again. Pass a
 * function to read the options from `env`.
 */
export function withBugtrail<Env, Message = unknown>(
  options: BugtrailOptions | ((env: Env) => BugtrailOptions),
  worker: ExportedHandler<Env, Message>,
): ExportedHandler<Env, Message> {
  const wrapped: Record<string, unknown> = { ...worker };
  for (const [name, handler] of Object.entries(worker)) {
    if (typeof handler !== 'function') continue;
    const original = handler as Handler;
    wrapped[name] = async (event: never, env: never, context: ExecutionContext) => {
      const settings = typeof options === 'function' ? options(env) : options;
      const details = { handler: name, ...DESCRIBE[name]?.(event) };
      const client = createClient(settings, context, details);
      clients.set(context, client);
      try {
        return await original.call(worker, event, env, context);
      } catch (error) {
        client.captureException(error);
        throw error;
      }
    };
  }
  return wrapped as ExportedHandler<Env, Message>;
}
