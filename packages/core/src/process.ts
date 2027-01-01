import type { AlertRequest } from './alerts.js';
import type { ResolvedConfig } from './config.js';
import { sha256Hex } from './crypto.js';
import type { BugtrailEvent } from './event.js';
import { culprit, fingerprint } from './fingerprint.js';
import { personOf } from './people.js';
import type { EventJob } from './queue.js';
import { translateEvent } from './source-maps.js';
import { isRegression } from './status.js';
import type { RecordEventResult } from './storage.js';

/** `alert` is what the project's channels should hear about, if anything. */
export interface Processed {
  result: RecordEventResult;
  alert: AlertRequest | null;
}

/** Groups and stores one scrubbed event. Safe to repeat: storage ignores a known event ID. */
export async function processEvent(
  job: EventJob,
  config: ResolvedConfig,
  maxEventsPerDay: number,
): Promise<Processed> {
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
  const about = {
    id: issueId,
    type: event.error.type,
    message: event.error.message,
    culprit: culprit(event),
  };
  const { result, issue, isNew } = await config.storage.recordEvent({
    issue: { ...about, fingerprint: hash },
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

  const alertOf = (type: AlertRequest['type']): AlertRequest => ({
    type,
    projectId,
    issue: {
      ...about,
      platform: event.platform,
      release: event.release ?? null,
      environment: event.environment ?? null,
      seenAt: occurredAt,
    },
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
    const changed = await config.storage.changeStatuses(projectId, [change]);
    // Of several events at once, only one makes the change.
    if (changed.length > 0) return { result, alert: alertOf('issue.regressed') };
  }
  return { result, alert: isNew ? alertOf('issue.created') : null };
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
