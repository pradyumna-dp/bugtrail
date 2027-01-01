import type { BugtrailEvent } from './event.js';

/** A scrubbed event on its way to storage. It must survive JSON unchanged. */
export interface EventJob {
  /** Raised when the shape changes, because old jobs can still be queued during an upgrade. */
  version: 1;
  projectId: string;
  receivedAt: number;
  event: BugtrailEvent;
}

/**
 * The contract every queue implements. Whatever consumes the queue passes each job to
 * `bugtrail.processJob()`, and tries again later when that fails. Delivering a job more than once,
 * or out of order, does no harm.
 *
 * Check an implementation with runQueueAdapterTests() from bugtrail-testkit.
 */
export interface QueueAdapter {
  /** Resolves once every job is safely queued, and rejects when any may not be. */
  send(jobs: readonly EventJob[]): Promise<void>;
}

/** A queue that Bugtrail empties itself, on a server. Cloudflare and Lambda deliver on their own. */
export interface ConsumableQueue extends QueueAdapter {
  /** Starts to take jobs and hands each to `handle`, until it is stopped. */
  consume(handle: (job: unknown) => Promise<void>, options?: ConsumeOptions): QueueConsumer;
}

export interface ConsumeOptions {
  /** Jobs at the same time. Default: 10. */
  concurrency?: number;
  /** How long to wait before looking again when there was nothing. Default: 1000. */
  pollMs?: number;
  /** Hears about a queue that cannot be reached, and about jobs that were given up. */
  onError?: (error: unknown) => void;
}

export interface QueueConsumer {
  /** Takes no more jobs, and resolves once those that were started are done. */
  stop(): Promise<void>;
}

/** With the waits of `retryDelaySeconds`, this many tries take about a day. */
export const MAX_ATTEMPTS = 30;

/** 30 seconds, then twice as long each time, up to an hour. */
export const retryDelaySeconds = (attempts: number): number =>
  Math.min(30 * 2 ** (Math.max(1, attempts) - 1), 3600);

/** A job that nobody else gets for some minutes. */
export interface ClaimedJob {
  /** Names this delivery, for the methods below. */
  receipt: string;
  job: unknown;
  /** How many times it was taken, this time included. */
  attempts: number;
}

/** What a queue has to be able to do for `consumeQueue`. */
export interface QueueSource {
  /** Takes up to `limit` jobs. It may wait a while for the first, but not once `signal` is aborted. */
  claim(limit: number, signal: AbortSignal): Promise<ClaimedJob[]>;
  done(claimed: ClaimedJob): Promise<void>;
  retryLater(claimed: ClaimedJob, delaySeconds: number): Promise<void>;
  /** Keeps the job aside. Without it, the queue decides by itself when it was tried enough. */
  giveUp?(claimed: ClaimedJob): Promise<void>;
}

/** How long to leave a queue alone that could not be reached. */
const UNREACHABLE_MS = 5000;

/** The loop that every queue on a server shares. */
export function consumeQueue(
  source: QueueSource,
  handle: (job: unknown) => Promise<void>,
  options: ConsumeOptions = {},
): QueueConsumer {
  const { concurrency = 10, pollMs = 1000 } = options;
  const onError = options.onError ?? ((error: unknown) => console.error('[bugtrail]', error));
  const stopping = new AbortController();
  const { signal } = stopping;
  const running = new Set<Promise<void>>();

  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done);
      if (signal.aborted) done();
    });

  async function work(claimed: ClaimedJob): Promise<void> {
    try {
      await handle(claimed.job);
    } catch {
      // Whoever handles it has reported the error.
      if (claimed.attempts < MAX_ATTEMPTS || !source.giveUp) {
        return source.retryLater(claimed, retryDelaySeconds(claimed.attempts));
      }
      await source.giveUp(claimed);
      onError(new Error(`Gave up on an event after ${claimed.attempts} tries`));
      return;
    }
    await source.done(claimed);
  }

  const loop = (async () => {
    while (!signal.aborted) {
      const free = concurrency - running.size;
      if (free <= 0) {
        await Promise.race(running);
        continue;
      }
      let claimed: ClaimedJob[];
      try {
        claimed = await source.claim(free, signal);
      } catch (error) {
        if (signal.aborted) break;
        onError(error);
        await pause(UNREACHABLE_MS);
        continue;
      }
      for (const one of claimed) {
        // When this fails, the job comes back by itself, and storing it twice does no harm.
        const task = work(one)
          .catch(onError)
          .finally(() => running.delete(task));
        running.add(task);
      }
      if (claimed.length === 0) await pause(pollMs);
    }
  })();

  return {
    async stop() {
      stopping.abort();
      await loop;
      await Promise.all(running);
    },
  };
}
