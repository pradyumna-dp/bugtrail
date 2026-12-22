import type { RateLimit } from '@cloudflare/workers-types';
import {
  type Bugtrail,
  type BugtrailConfig,
  createBugtrail,
  type RateLimiter,
} from 'bugtrail-core';

/** The parts of a Workers ExecutionContext that Bugtrail uses. */
export interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface BugtrailWorker<Env> {
  fetch(request: Request, env: Env, context: WorkerContext): Promise<Response>;
  /** Runs on the Worker's cron triggers and deletes data past its retention period. */
  scheduled(controller: unknown, env: Env, context: WorkerContext): Promise<void>;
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
      bugtrail = createBugtrail(configure(env));
      instances.set(env, bugtrail);
    }
    return bugtrail;
  }

  return {
    fetch(request, env, context) {
      // Wrapped, because waitUntil fails when called without its own context as `this`.
      return instance(env).fetch(request, {
        waitUntil: (promise) => context.waitUntil(promise),
      });
    },
    async scheduled(_controller, env) {
      const result = await instance(env).runMaintenance();
      console.log('[bugtrail] deleted expired data', JSON.stringify(result));
    },
  };
}

/**
 * Uses a Workers rate limiting binding. The limit itself is set in wrangler.toml. Cloudflare counts
 * approximately and separately in each of its locations.
 */
export function workersRateLimiter(binding: RateLimit): RateLimiter {
  return {
    async take(keyId, events) {
      const { success } = await binding.limit({ key: keyId, delta: events });
      return success;
    },
  };
}
