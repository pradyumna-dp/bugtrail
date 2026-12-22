import type { MessageSendRequest, Queue } from '@cloudflare/workers-types';
import type { EventJob, QueueAdapter } from 'bugtrail-core';

// Cloudflare accepts 100 messages and 256 KB in one call. The size stays well below that, because
// Cloudflare adds about 100 bytes of its own to each message.
const MAX_MESSAGES = 100;
const MAX_BYTES = 230_000;

/** Queues events with a Cloudflare Queues producer binding. */
export function cloudflareQueue(binding: Queue): QueueAdapter {
  return {
    async send(jobs) {
      for (const batch of batches(jobs)) await binding.sendBatch(batch);
    },
  };
}

function* batches(jobs: readonly EventJob[]): Generator<MessageSendRequest<EventJob>[]> {
  let batch: MessageSendRequest<EventJob>[] = [];
  let bytes = 0;
  for (const job of jobs) {
    const size = new TextEncoder().encode(JSON.stringify(job)).byteLength;
    if (batch.length === MAX_MESSAGES || (batch.length > 0 && bytes + size > MAX_BYTES)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push({ body: job, contentType: 'json' });
    bytes += size;
  }
  if (batch.length > 0) yield batch;
}
