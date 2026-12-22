# bugtrail-core

The server side of Bugtrail as one web-standard handler. It uses no Node-only APIs.

```ts
import { createBugtrail } from 'bugtrail-core';

const bugtrail = createBugtrail({ storage, basePath: '/bugtrail' });
const response = await bugtrail.fetch(request, { waitUntil });
```

| Endpoint                                            | Auth                                |
| --------------------------------------------------- | ----------------------------------- |
| `POST /api/v1/events`                               | Ingest key in `x-bugtrail-key`      |
| `GET /api/v1/projects`                              | Read key in `Authorization: Bearer` |
| `GET /api/v1/projects/{id}/issues`                  | Read key                            |
| `GET /api/v1/projects/{id}/usage`                   | Read key                            |
| `GET /api/v1/issues/{id}` and `/issues/{id}/events` | Read key                            |
| `GET /api/v1/events/{id}`                           | Read key                            |
| `GET /healthz`                                      | None                                |

Lists take `limit` (1 to 100) and `cursor`, and return `nextCursor`.

**Processing** is inline by default: events are stored after the response is sent, and an event is lost
if the database fails at that moment. Set `queue` to close that gap. Events are then queued before the
response, and whatever consumes the queue passes each one to `bugtrail.processJob()`. If the queue
refuses an event, it is processed inline. Events are scrubbed before they are queued.

A key seen in the last hour keeps working while the database is down. A server process that has not
seen the key answers `500`, and the SDK tries again.

**Repeats**: an event that matches one stored in the last minute, in everything but its ID and time, is
counted without storing it again. Set `limits.repeatWindowSeconds` to change that, or to 0 to store
every event. Repeats have a daily limit of their own, equal to `maxEventsPerDay`.

**Limits** protect a public ingest key from abuse:

| Setting                                           | Default                          | What happens over it                   |
| ------------------------------------------------- | -------------------------------- | -------------------------------------- |
| `rateLimiter`                                     | 100 events a minute per key      | `429`, with `Retry-After`              |
| `limits.maxEventsPerDay`                          | 5,000 stored events per project  | Dropped, then `429` until midnight UTC |
| `limits.maxEventBytes`                            | 100 KB per event after scrubbing | That event is rejected                 |
| `limits.maxBodyBytes`, `limits.maxEventsPerBatch` | 256 KB, 20 events                | `413`                                  |

The default rate limiter counts in memory, per process. The daily quota is exact. Dropped events are
counted approximately and shown by the usage endpoint. Someone who copies a key can still use up that
project's quota for the day, and a revoked ingest key can keep working for up to a minute, or an
hour while the database is down.

**Retention**: call `bugtrail.runMaintenance()` on a schedule. It deletes events 30 days after they
arrived (`retention.eventDays`) and issues 90 days after they were last seen
(`retention.issueDays`). An issue's `eventCount` still includes its deleted events.

**Scrubbing** removes emails, passwords, tokens and card-like numbers from messages, URLs, stack
frames, context and tags. `userId` and `installId` are stored as sent. Add `scrubRules` for more.

**Grouping** uses the error type, the message with IDs and numbers removed, and the top five stack
frames without line numbers or build hashes. Frames from browser extensions and injected scripts are
skipped unless the stack has nothing else. Override it with `fingerprintRules`.
