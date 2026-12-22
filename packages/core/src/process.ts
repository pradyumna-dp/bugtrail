import type { ResolvedConfig } from './config.js';
import { sha256Hex } from './crypto.js';
import type { BugtrailEvent } from './event.js';
import { culprit, fingerprint } from './fingerprint.js';
import type { EventJob } from './queue.js';
import type { RecordEventResult } from './storage.js';

/** Groups and stores one scrubbed event. Safe to repeat: storage ignores a known event ID. */
export async function processEvent(
  job: EventJob,
  config: ResolvedConfig,
): Promise<RecordEventResult> {
  const { projectId, receivedAt, event } = job;
  const { maxEventsPerDay, repeatWindowSeconds } = config.limits;
  const hash = await fingerprint(event, config.fingerprintRules);

  return config.storage.recordEvent({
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
    contentHash: repeatWindowSeconds > 0 ? await contentHash(event) : null,
    repeatWindowMs: repeatWindowSeconds * 1000,
    maxEventsPerDay,
  });
}

/** Equal for events that differ only in their ID and time. */
function contentHash({ eventId: _id, timestamp: _time, ...content }: BugtrailEvent) {
  return sha256Hex(JSON.stringify(content));
}

export function isEventJob(value: unknown): value is EventJob {
  const job = value as Partial<EventJob> | null;
  return (
    typeof job === 'object' &&
    job?.version === 1 &&
    typeof job.projectId === 'string' &&
    typeof job.receivedAt === 'number' &&
    typeof job.event?.eventId === 'string'
  );
}
