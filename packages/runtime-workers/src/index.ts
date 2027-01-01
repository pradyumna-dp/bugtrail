import type { RateLimit } from '@cloudflare/workers-types';
import {
  type Bugtrail,
  type BugtrailConfig,
  createBugtrail,
  memoryRateLimiter,
  type RateLimiter,
} from 'bugtrail-core';

/** The parts of a Workers ExecutionContext that Bugtrail uses. */
export interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

/** The parts of a queue message that Bugtrail uses. */
export interface WorkerMessage {
  readonly body: unknown;
  /** How many times it was delivered, starting at 1. */
  readonly attempts: number;
  ack(): void;
  retry(options: { delaySeconds: number }): void;
}

export interface BugtrailWorker<Env> {
  fetch(request: Request, env: Env, context: WorkerContext): Promise<Response>;
  /** Consumes the event queue. It also accepts jobs replayed from the dead-letter queue. */
  queue(batch: { readonly messages: readonly WorkerMessage[] }, env: Env): Promise<void>;
  /** Runs on the Worker's cron triggers and deletes data past its retention period. */
  scheduled(controller: unknown, env: Env, context: WorkerContext): Promise<void>;
}

/** 30 seconds, then twice as long each time, up to an hour. */
function retryDelay(attempts: number): number {
  return Math.min(30 * 2 ** (attempts - 1), 3600);
}

/** Made by "bugtrail deploy". Encrypts the addresses and passwords of alert channels. */
const SECRET = 'BUGTRAIL_SECRET';

/** Fills in what alerts need, so that an existing config gets them without a change. */
function withAlerts(config: BugtrailConfig, env: object): BugtrailConfig {
  const secret = (env as Record<string, unknown>)[SECRET];
  return {
    ...config,
    alerts: {
      ...(typeof secret === 'string' && secret && { encryptionSecret: secret }),
      connect: async (address, options) => {
        // Loaded when needed, because only Workers have it.
        const { connect } = await import('cloudflare:sockets');
        return connect(address, options);
      },
      ...config.alerts,
    },
  };
}

/**
 * Runs Bugtrail as a Worker. Bindings such as D1 only exist on `env`, so the config is a function
 * of it; the function runs once per isolate, not once per request.
 */
export function createWorker<Env extends object>(
  configure: (env: Env) => BugtrailConfig,
): BugtrailWorker<Env> {
  const instances = new WeakMap<Env, Bugtrail>();
  function instance(env: Env): Bugtrail {
    let bugtrail = instances.get(env);
    if (!bugtrail) {
      bugtrail = createBugtrail(withAlerts(configure(env), env));
      instances.set(env, bugtrail);
    }
    return bugtrail;
  }

  return {
    fetch(request, env, context) {
      // Wrapped, because waitUntil fails when called without its own context as `this`.
      return instance(env).fetch(request, {
        waitUntil: (promise) => context.waitUntil(promise),
        // Cloudflare sets this itself, whatever the sender put there.
        clientIp: request.headers.get('cf-connecting-ip') ?? undefined,
      });
    },
    async queue(batch, env) {
      // One at a time: D1 runs one query at a time anyway. Each message succeeds or fails alone.
      for (const message of batch.messages) {
        try {
          await instance(env).processJob(message.body);
          message.ack();
        } catch {
          // processJob has already reported the error.
          message.retry({ delaySeconds: retryDelay(message.attempts) });
        }
      }
    },

    async scheduled(_controller, env) {
      const result = await instance(env).runMaintenance();
      console.log('[bugtrail] deleted expired data', JSON.stringify(result));
    },
  };
}

/**
 * Counts in this isolate first, then with a Workers rate limiting binding. Cloudflare updates its
 * counts in the background, so on its own it lets a short burst through; one isolate counts exactly,
 * but cannot see the others.
 *
 * Set `eventsPerMinute` to the binding's limit in wrangler.toml, which code cannot read.
 */
export function workersRateLimiter(
  binding: RateLimit,
  options: { eventsPerMinute: number },
): RateLimiter {
  const isolate = memoryRateLimiter(options);
  return {
    async take(keyId, events) {
      if (!(await isolate.take(keyId, events))) return false;
      const { success } = await binding.limit({ key: keyId, delta: events });
      return success;
    },
  };
}
