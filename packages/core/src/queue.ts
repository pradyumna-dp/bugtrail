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
