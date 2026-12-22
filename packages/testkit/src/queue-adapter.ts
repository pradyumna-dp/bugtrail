import type { EventJob, QueueAdapter } from 'bugtrail-core';
import { describe, expect, it, vi } from 'vitest';

export interface QueueAdapterTestOptions {
  name: string;
  /** `received` returns every job the queue has delivered so far, in any order. */
  createQueue(): { queue: QueueAdapter; received(): readonly unknown[] };
}

/** The behaviour every QueueAdapter must have. Call it from a Vitest test file. */
export function runQueueAdapterTests({ name, createQueue }: QueueAdapterTestOptions): void {
  describe(`QueueAdapter contract: ${name}`, () => {
    const { queue, received } = createQueue();

    const newJob = (message = 'boom'): EventJob => ({
      version: 1,
      projectId: crypto.randomUUID(),
      receivedAt: Date.UTC(2026, 0, 1),
      event: {
        eventId: crypto.randomUUID(),
        timestamp: '2026-01-01T00:00:00.000Z',
        platform: 'web',
        error: { type: 'TypeError', message, frames: [{ file: 'a.js', line: 1 }] },
        context: { online: true, count: 3 },
        tags: { feature: 'checkout' },
      },
    });

    /** Waits for the jobs. A queue may deliver twice, so extra copies are fine. */
    async function expectDelivered(jobs: EventJob[]) {
      await vi.waitFor(
        () => {
          const delivered = new Map(
            received().map((job) => [(job as EventJob).event.eventId, job as EventJob]),
          );
          const missing = jobs.filter((job) => !delivered.has(job.event.eventId));
          expect(missing).toHaveLength(0);
          for (const job of jobs) expect(delivered.get(job.event.eventId)).toEqual(job);
        },
        { timeout: 10_000, interval: 50 },
      );
    }

    it('delivers a job unchanged', async () => {
      const job = newJob("it's \u{1F41B}\n");
      await queue.send([job]);
      await expectDelivered([job]);
    });

    it('delivers many jobs sent at once', async () => {
      const jobs = Array.from({ length: 150 }, () => newJob());
      await queue.send(jobs);
      await expectDelivered(jobs);
    });

    it('delivers jobs as large as the server accepts', async () => {
      const jobs = Array.from({ length: 5 }, () => newJob('x'.repeat(100_000)));
      await queue.send(jobs);
      await expectDelivered(jobs);
    });

    it('accepts an empty list', async () => {
      await expect(queue.send([])).resolves.toBeUndefined();
    });
  });
}
