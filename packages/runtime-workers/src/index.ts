import { type Bugtrail, type BugtrailConfig, createBugtrail } from 'bugtrail-core';

/** The parts of a Workers ExecutionContext that Bugtrail uses. */
export interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface BugtrailWorker<Env> {
  fetch(request: Request, env: Env, context: WorkerContext): Promise<Response>;
}

/**
 * Runs Bugtrail as a Worker. Bindings such as D1 only exist on `env`, so the config is a function
 * of it; the function runs once per isolate, not once per request.
 */
export function createWorker<Env extends object>(
  configure: (env: Env) => BugtrailConfig,
): BugtrailWorker<Env> {
  const instances = new WeakMap<Env, Bugtrail>();
  return {
    fetch(request, env, context) {
      let bugtrail = instances.get(env);
      if (!bugtrail) {
        bugtrail = createBugtrail(configure(env));
        instances.set(env, bugtrail);
      }
      // Wrapped, because waitUntil fails when called without its own context as `this`.
      return bugtrail.fetch(request, { waitUntil: (promise) => context.waitUntil(promise) });
    },
  };
}
