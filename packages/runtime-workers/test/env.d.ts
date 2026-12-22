type TestEnv = Record<'DB' | 'EMPTY_DB', import('@cloudflare/workers-types').D1Database> & {
  LIMITER: import('@cloudflare/workers-types').RateLimit;
};

declare module 'cloudflare:workers' {
  export const env: TestEnv;
}

declare module 'cloudflare:test' {
  export function createExecutionContext(): { waitUntil(promise: Promise<unknown>): void };
  export function createMessageBatch(
    queue: string,
    messages: { id: string; timestamp: Date; attempts: number; body: unknown }[],
  ): { messages: import('../src/index.js').WorkerMessage[] };
  export function getQueueResult(
    batch: object,
    context: object,
  ): Promise<{
    explicitAcks: string[];
    retryMessages: { msgId: string }[];
  }>;
  export function waitOnExecutionContext(context: unknown): Promise<void>;
}
