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

**Processing** is inline: events are stored after the response is sent. If the database fails at that
moment the event is lost and `onError` is called. A queue will close that gap.

**Limits** protect a public ingest key from abuse:

| Setting                                           | Default                         | What happens over it                   |
| ------------------------------------------------- | ------------------------------- | -------------------------------------- |
| `rateLimiter`                                     | 100 events a minute per key     | `429`, with `Retry-After`              |
| `limits.maxEventsPerDay`                          | 5,000 stored events per project | Dropped, then `429` until midnight UTC |
| `limits.maxBodyBytes`, `limits.maxEventsPerBatch` | 256 KB, 20 events               | `413`                                  |

The default rate limiter counts in memory, per process. The daily quota is exact. Dropped events are
counted approximately and shown by the usage endpoint. Someone who copies a key can still use up that
project's quota for the day, and a revoked ingest key can keep working for up to a minute.

**Retention**: call `bugtrail.runMaintenance()` on a schedule. It deletes events 30 days after they
arrived (`retention.eventDays`) and issues 90 days after they were last seen
(`retention.issueDays`). An issue's `eventCount` still includes its deleted events.

**Scrubbing** removes emails, passwords, tokens and card-like numbers from messages, URLs, stack
frames, context and tags. `userId` and `installId` are stored as sent. Add `scrubRules` for more.

**Grouping** uses the error type, the message with IDs and numbers removed, and the top five stack
frames without line numbers or build hashes. Frames from browser extensions and injected scripts are
skipped unless the stack has nothing else. Override it with `fingerprintRules`.
