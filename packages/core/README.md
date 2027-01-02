<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-core</h1>

<p><strong>The server side of Bugtrail, as one web-standard handler.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-core"><img src="https://img.shields.io/npm/v/bugtrail-core?color=2c5bf2" alt="Version on npm"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml"><img src="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-green" alt="Licence: Apache 2.0"></a>
</p>

<p>
<a href="https://github.com/pradyumna-dp/bugtrail#readme">What is Bugtrail?</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#get-started">Get started</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#packages">All packages</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail/issues">Report a problem</a>
</p>

</div>

> Part of [Bugtrail](https://github.com/pradyumna-dp/bugtrail), open-source error tracking that runs in your own cloud. Your errors stay with you.

> **Just want Bugtrail running?** Use [create-bugtrail](https://www.npmjs.com/package/create-bugtrail). This package is for mounting it in an
> app of your own, and is installed for you otherwise.

## In three lines

```ts
import { createBugtrail } from 'bugtrail-core';

const bugtrail = createBugtrail({ storage, basePath: '/bugtrail' });
const response = await bugtrail.fetch(request, { waitUntil });
```

It uses no Node-only APIs. For storage, take the package of your database:

| Database             | Package                                                                              |
| -------------------- | ------------------------------------------------------------------------------------ |
| Cloudflare D1        | [bugtrail-storage-d1](https://www.npmjs.com/package/bugtrail-storage-d1)             |
| Postgres             | [bugtrail-storage-postgres](https://www.npmjs.com/package/bugtrail-storage-postgres) |
| MySQL                | [bugtrail-storage-mysql](https://www.npmjs.com/package/bugtrail-storage-mysql)       |
| A SQLite file, Turso | [bugtrail-storage-sqlite](https://www.npmjs.com/package/bugtrail-storage-sqlite)     |

## What it does

- **Takes errors in** with per-project keys, rate limits, daily quotas and size limits.
- **Cleans them** of emails, passwords, tokens and card-like numbers before storing.
- **Groups them** into issues, and notices when a resolved one comes back.
- **Explains them** with source maps and R8 mappings.
- **Serves them** to the dashboard, to scripts, and to coding agents over MCP.
- **Forgets on request,** by deleting one person's errors, and by expiring old data on its own.

![One issue in Bugtrail: counts, a chart, releases, environments and the stack trace](https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/issue-light.png)

## Reference

### Endpoints

Every address below starts with `/api/v1/`, except those that begin with `/`.

| Endpoint                                                                                     | Who may use it                  |
| -------------------------------------------------------------------------------------------- | ------------------------------- |
| `POST events`                                                                                | Ingest key, in `x-bugtrail-key` |
| `POST /otlp/v1/logs` and `/otlp/v1/traces`, for OpenTelemetry                                | Ingest key, in `x-bugtrail-key` |
| `GET projects`, `projects/{id}/issues`, `stats`, `facets`, `statuses`, `usage`               | Viewer                          |
| `GET issues/{id}`, `issues/{id}/events`, `stats`, `history`, `GET events/{id}`, `GET health` | Viewer                          |
| `POST projects/{id}/issues/status`, `DELETE issues/{id}/history/{change}` (undo)             | Member                          |
| `PATCH projects/{id}`, and `projects/{id}/keys`, `statuses`, `members`, `audit`              | Admin                           |
| `GET` and `PUT projects/{id}/limits` and `privacy`, `DELETE projects/{id}`                   | Admin                           |
| `GET` and `POST projects/{id}/alerts`, `POST .../alerts/{channel}/test`, `DELETE`            | Admin                           |
| `POST projects/{id}/data/search` and `data/delete`                                           | Admin                           |
| `POST projects`, `users`                                                                     | Owner                           |
| `auth/login`, `logout`, `me`, `invite`, `accept`, `salt`                                     | Anyone                          |
| `GET /healthz`                                                                               | Anyone                          |

A person logs in and gets a session cookie. A script sends a read key as `Authorization: Bearer`, which
gives it the rights of a viewer. A project someone may not see answers `404`.

The issues list takes `status` (repeatable), `platform`, `release`, `environment`, `text` and
`sort` (`lastSeen`, `firstSeen` or `eventCount`). Charts take `days` (1, 7, 14, 30 or 90).

Lists take `limit` (1 to 100) and `cursor`, and return `nextCursor`.

**Processing** is inline by default: events are stored after the response is sent, and an event is lost
if the database fails at that moment. Set `queue` to close that gap. Events are then queued before the
response, and whatever consumes the queue passes each one to `bugtrail.processJob()`. If the queue
refuses an event, it is stored before the response; when that fails too, the answer is `503` and the SDK tries again. Events are scrubbed before they are queued.

A key seen in the last hour keeps working while the database is down. A server process that has not
seen the key answers `500`, and the SDK tries again.

**Repeats**: an event that matches one stored in the last minute, in everything but its ID and time, is
counted without storing it again. Set `limits.repeatWindowSeconds` to change that, or to 0 to store
every event. Repeats have a daily limit of their own, equal to `maxEventsPerDay`.

**Statuses**: an issue is open, in progress, resolved, ignored or regressed, or has one of the project's own
statuses. A resolved issue becomes Regressed when it is seen in a newer release. Events from the release it
was resolved in, or from older ones, do not count, because people keep running those for a while. Without
release names, any later event counts.

**Passwords** never reach the server. The browser stretches them with PBKDF2 (600,000 rounds) and sends
the result, of which only a hash is stored. An account locks for five minutes after ten wrong passwords.

**Limits** protect a public ingest key from abuse:

| Setting                                           | Default                          | What happens over it                   |
| ------------------------------------------------- | -------------------------------- | -------------------------------------- |
| `rateLimiter`                                     | 100 events a minute per key      | `429`, with `Retry-After`              |
| `limits.maxEventsPerDay`                          | 5,000 stored events per project  | Dropped, then `429` until midnight UTC |
| `limits.maxEventBytes`                            | 100 KB per event after scrubbing | That event is rejected                 |
| `limits.maxBodyBytes`, `limits.maxEventsPerBatch` | 256 KB, 20 events                | `413`                                  |
| `limits.maxOtlpBodyBytes`                         | 4 MB, unpacked                   | `413`                                  |
| `limits.maxOtlpErrorsPerBatch`                    | 100 errors                       | The rest is refused                    |

The default rate limiter counts in memory, per process. The daily quota is exact. Dropped events are
counted approximately and shown by the usage endpoint. Someone who copies a key can still use up that
project's quota for the day, and a revoked ingest key can keep working for up to a minute, or an
hour while the database is down.

**One project**: an admin can give a project its own daily limit, days to keep events and sampling rate, on its
Settings page; what is left empty follows these settings. Sampling keeps that share of events and counts the rest,
so a rare error may not be stored at all. A project can also be deleted there, with everything in it except the log
of changes.

**Deleting someone's data**: under Settings > Delete data, or with `POST projects/{id}/data/search` and then
`.../data/delete`, an admin finds events by `userId`, `installId` or a `text` of at least three characters,
optionally with `from` and `to` times, and deletes them. An issue left without events goes too, and an issue
that keeps some takes its title from one of them and counts that much less; the hourly charts stay as they were. The log of changes notes how many, never what was searched for.
Events still in a queue are stored after the deletion, and an issue whose events had already expired keeps its
title until it expires.

**Android apps**: an ingest key can name the package names it is for, when you create it. Events that name
another app, or none, are refused, so give the Android app a key of its own. A package name can be faked: this stops
casual misuse, and the rate limit and quota stop floods.

**Coding agents**: `/mcp` answers the [Model Context Protocol](https://modelcontextprotocol.io) over HTTP. An agent
key, sent as `Authorization: Bearer`, reads errors and changes issue statuses, and with the setup permission creates
projects and ingest keys. It deletes nothing. See [bugtrail-mcp](https://www.npmjs.com/package/bugtrail-mcp).

**Database size**: the health page shows how much space the database takes, and warns at 80% of
`limits.maxDatabaseBytes`. The default is 500 MB, which is what D1 holds on Cloudflare's free plan; on the paid plan,
set it to `10_000_000_000`.

**More than one database**: `databases: { shop: { storage, maxDatabaseBytes, whenFull } }` adds others, by name, next to
`storage`. What you leave out of the last two follows `limits`. A project is created in one of them and stays there. See [the guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/databases.md).

**When the database is nearly full**: `limits.whenFull` says what happens at 90% of that maximum. With more than one database, this
only affects the projects in the full one.

| `whenFull`        | What happens                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| `'delete-oldest'` | The cleanup deletes the oldest events in that database, of any project. Issues, counts and history stay. |
| `'refuse'`        | New events get status 429 with the code `storage_full`, and are counted as dropped.                      |
| not set           | Nothing is deleted or refused. The health page asks you to choose.                                       |

Deleting happens when the cleanup runs, so the database can pass 90% between runs. Source maps take room too, but
are never deleted for space: if they alone fill the database, `delete-oldest` deletes every event. The
[capacity guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/capacity.md) helps you work out the size you need.

**Retention**: call `bugtrail.runMaintenance()` on a schedule. It deletes events 30 days after they
arrived (`retention.eventDays`, or the project's own) and issues 90 days after they were last seen
(`retention.issueDays`). An issue's `eventCount` still includes its deleted events.

**Scrubbing** removes emails, passwords, tokens and card-like numbers from messages, URLs, stack
frames, context and tags. Add `scrubRules` for more. A project keeps the `userId` as sent, unless an admin turns that off,
and the IP address of browsers and devices only if an admin turns that on. See the
[privacy guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/privacy.md).

**Affected users**: an issue's `userCount` counts each `userId` once, or each `installId` where there is no user ID. It is
kept as a hash until the issue is deleted.

**Keys** can stop working at a set time: pass `expiresAt` when you create one.

**Alerts** go out for a new issue and for one that regressed, at most `limits.maxAlertsPerHour` for each project (10). They need
`alerts.encryptionSecret`, which the Workers runtime reads from `BUGTRAIL_SECRET`, and for email also `alerts.connect`. See the
[alerts guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/alerts.md).

**Lost events**: an SDK that had to give up on events says how many with the next batch, in `dropped`. The health page shows
them for the last 7 days.

**Source maps** uploaded with `bugtrail sourcemaps upload` put the source's files, lines and function names in place of
the built ones before grouping. They are deleted once no error has needed them for `retention.issueDays`.

**Grouping** uses the error type, the message with IDs and numbers removed, and the top five stack
frames without line numbers or build hashes. Frames from libraries (`node_modules`, Node, Android, Java),
browser extensions and injected scripts are skipped unless the stack has nothing else. Override it with `fingerprintRules`.
