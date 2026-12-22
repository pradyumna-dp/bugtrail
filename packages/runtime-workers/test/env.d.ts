type TestEnv = Record<'DB' | 'EMPTY_DB', import('@cloudflare/workers-types').D1Database> & {
  LIMITER: import('@cloudflare/workers-types').RateLimit;
};

declare module 'cloudflare:workers' {
  export const env: TestEnv;
}

declare module 'cloudflare:test' {
  export function createExecutionContext(): { waitUntil(promise: Promise<unknown>): void };
  export function waitOnExecutionContext(context: unknown): Promise<void>;
}
