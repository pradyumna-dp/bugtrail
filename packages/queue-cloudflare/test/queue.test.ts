import { env } from 'cloudflare:workers';
import type { Queue } from '@cloudflare/workers-types';
import type { EventJob } from 'bugtrail-core';
import { runQueueAdapterTests } from 'bugtrail-testkit';
import { expect, it, vi } from 'vitest';
import { cloudflareQueue } from '../src/index.js';
import { received } from './consumer.js';

runQueueAdapterTests({
  name: 'Cloudflare Queues',
  createQueue: () => ({ queue: cloudflareQueue(env.EVENTS), received: () => received }),
});

it("stays within Cloudflare's limits for one call", async () => {
  const sendBatch = vi.fn(async () => {});
  const queue = cloudflareQueue({ sendBatch } as unknown as Queue);
  const job = (message: string): EventJob => ({
    version: 1,
    projectId: 'p',
    receivedAt: 1,
    event: {
      eventId: crypto.randomUUID(),
      timestamp: '2026-01-01T00:00:00Z',
      platform: 'web',
      error: { type: 'Error', message },
    },
  });
  await queue.send(Array.from({ length: 250 }, () => job('small')));
  await queue.send(Array.from({ length: 5 }, () => job('é'.repeat(50_000))));
  const sizes = sendBatch.mock.calls.map((call) => (call as unknown as [unknown[]])[0].length);
  expect(sizes).toEqual([100, 100, 50, 2, 2, 1]);
});

it('fails when Cloudflare refuses the messages', async () => {
  const sendBatch = () => Promise.reject(new Error('queue down'));
  const queue = cloudflareQueue({ sendBatch } as unknown as Queue);
  await expect(queue.send([{} as EventJob])).rejects.toThrow('queue down');
});
