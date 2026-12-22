import type { ResolvedConfig } from './config.js';
import { sha256Hex } from './crypto.js';
import type { BugtrailEvent } from './event.js';
import { culprit, fingerprint } from './fingerprint.js';
import { scrubEvent } from './scrub.js';
import type { RecordEventResult } from './storage.js';

/** An accepted event on its way to storage. A queue will carry this same shape. */
export interface EventJob {
  projectId: string;
  receivedAt: number;
  event: BugtrailEvent;
}

/** Scrubs, groups and stores one event. Safe to repeat: storage ignores a known event ID. */
export async function processEvent(
  job: EventJob,
  config: ResolvedConfig,
): Promise<RecordEventResult> {
  const { projectId, receivedAt } = job;
  const event = scrubEvent(job.event, config.limits, config.scrubRules);
  const hash = await fingerprint(event, config.fingerprintRules);

  return config.storage.recordEvent({
    maxEventsPerDay: config.limits.maxEventsPerDay,
    issue: {
      // Derived rather than random, so concurrent first events agree on the ID.
      id: (await sha256Hex(`${projectId}\n${hash}`)).slice(0, 32),
      fingerprint: hash,
      type: event.error.type,
      message: event.error.message,
      culprit: culprit(event),
    },
    event: {
      id: event.eventId,
      projectId,
      // A device clock can run ahead; an event never happened after it arrived.
      occurredAt: Math.max(0, Math.min(Date.parse(event.timestamp), receivedAt)),
      receivedAt,
      payload: event,
    },
  });
}

/** Processes every job; one failure does not stop the rest. Returns how many were over quota. */
export async function processAll(jobs: EventJob[], config: ResolvedConfig): Promise<number> {
  let overQuota = 0;
  for (const job of jobs) {
    try {
      if ((await processEvent(job, config)) === 'over_quota') overQuota += 1;
    } catch (error) {
      config.onError(error);
    }
  }
  return overQuota;
}
