import type { ResolvedConfig } from './config.js';
import { sha256Hex } from './crypto.js';
import type { BugtrailEvent } from './event.js';
import { culprit, fingerprint } from './fingerprint.js';
import { personOf } from './people.js';
import type { EventJob } from './queue.js';
import { translateEvent } from './source-maps.js';
import { isRegression } from './status.js';
import type { RecordEventResult } from './storage.js';

/** Groups and stores one scrubbed event. Safe to repeat: storage ignores a known event ID. */
export async function processEvent(
  job: EventJob,
  config: ResolvedConfig,
  maxEventsPerDay: number,
): Promise<RecordEventResult> {
  const { projectId, receivedAt } = job;
  const { maxStackFrames, repeatWindowSeconds } = config.limits;
  // An error in the wrong words is still worth more than none.
  const event = await translateEvent(job.event, projectId, config.storage, maxStackFrames).catch(
    (error) => {
      config.onError(error);
      return job.event;
    },
  );
  // After translating, so that an issue stays the same from one build to the next.
  const hash = await fingerprint(event, config.fingerprintRules);
  // Derived rather than random, so concurrent first events agree on the ID.
  const issueId = (await sha256Hex(`${projectId}\n${hash}`)).slice(0, 32);

  // A device clock can run ahead; an event never happened after it arrived.
  const occurredAt = Math.max(0, Math.min(Date.parse(event.timestamp), receivedAt));
  const { result, issue } = await config.storage.recordEvent({
    issue: {
      id: issueId,
      fingerprint: hash,
      type: event.error.type,
      message: event.error.message,
      culprit: culprit(event),
    },
    event: {
      id: event.eventId,
      projectId,
      occurredAt,
      receivedAt,
      payload: event,
    },
    person: await personOf(projectId, event),
    contentHash: repeatWindowSeconds > 0 ? await contentHash(event) : null,
    repeatWindowMs: repeatWindowSeconds * 1000,
    maxEventsPerDay,
  });

  // Also for a duplicate, in case an earlier try stopped between storing the event and this.
  const wasRecorded = result === 'stored' || result === 'repeated' || result === 'duplicate';
  if (wasRecorded && issue && isRegression(issue, { occurredAt, release: event.release ?? null })) {
    const change = {
      id: crypto.randomUUID(),
      issueId,
      to: 'regressed',
      at: Date.now(),
      by: null,
      note: event.release ? `Seen again in ${event.release}` : null,
      onlyFrom: 'resolved',
    };
    await config.storage.changeStatuses(projectId, [change]);
  }
  return result;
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
