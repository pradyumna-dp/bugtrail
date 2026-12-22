import type { D1Database } from '@cloudflare/workers-types';
import {
  type BugtrailEvent,
  type Issue,
  type KeyRecord,
  type KeyType,
  type Page,
  type PageRequest,
  type Platform,
  type Project,
  SchemaOutdatedError,
  type StorageAdapter,
  type StoredEvent,
  type Usage,
} from 'bugtrail-core';
import { missingMigrations } from './migrate.js';

const DAY_MS = 86_400_000;

interface ProjectRow {
  id: string;
  name: string;
  created_at: number;
}

interface KeyRow {
  id: string;
  type: string;
  name: string;
  key_hash: string;
  project_ids: string;
  allowed_origins: string | null;
  created_at: number;
  expires_at: number | null;
  revoked_at: number | null;
}

interface IssueRow {
  id: string;
  project_id: string;
  fingerprint: string;
  type: string;
  message: string;
  culprit: string | null;
  status: string;
  platform: string;
  first_release: string | null;
  last_release: string | null;
  first_seen: number;
  last_seen: number;
  event_count: number;
}

interface EventRow {
  project_id: string;
  id: string;
  issue_id: string;
  occurred_at: number;
  received_at: number;
  payload: string;
}

const toProject = (row: ProjectRow): Project => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
});

const toKey = (row: KeyRow): KeyRecord => ({
  id: row.id,
  type: row.type as KeyType,
  name: row.name,
  hash: row.key_hash,
  projectIds: JSON.parse(row.project_ids) as string[],
  allowedOrigins:
    row.allowed_origins === null ? null : (JSON.parse(row.allowed_origins) as string[]),
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
});

const toIssue = (row: IssueRow): Issue => ({
  id: row.id,
  projectId: row.project_id,
  fingerprint: row.fingerprint,
  type: row.type,
  message: row.message,
  culprit: row.culprit,
  status: row.status,
  platform: row.platform as Platform,
  firstRelease: row.first_release,
  lastRelease: row.last_release,
  firstSeen: row.first_seen,
  lastSeen: row.last_seen,
  eventCount: row.event_count,
});

const toEvent = (row: EventRow): StoredEvent => ({
  id: row.id,
  projectId: row.project_id,
  issueId: row.issue_id,
  occurredAt: row.occurred_at,
  receivedAt: row.received_at,
  payload: JSON.parse(row.payload) as BugtrailEvent,
});

/** Runs a query that fetched one row more than the page, to learn whether another page follows. */
function toPage<Row, T extends { id: string }>(
  rows: Row[],
  limit: number,
  convert: (row: Row) => T,
  time: (item: T) => number,
): Page<T> {
  const items = rows.slice(0, limit).map(convert);
  const last = items.at(-1);
  return { items, next: rows.length > limit && last ? { time: time(last), id: last.id } : null };
}

/** Stores Bugtrail data in a Cloudflare D1 database. Run migrate() on the database first. */
export function d1Storage(db: D1Database): StorageAdapter {
  async function page<Row>(
    { table, owner, time }: { table: string; owner: string; time: string },
    ownerId: string,
    { limit, after }: PageRequest,
  ): Promise<Row[]> {
    const position = after ? `AND (${time}, id) < (?, ?)` : '';
    const { results } = await db
      .prepare(
        `SELECT * FROM ${table} WHERE ${owner} = ? ${position}
         ORDER BY ${time} DESC, id DESC LIMIT ?`,
      )
      .bind(ownerId, ...(after ? [after.time, after.id] : []), limit + 1)
      .all<Row>();
    return results;
  }

  return {
    async checkSchema() {
      const missing = await missingMigrations(db);
      if (missing.length > 0) {
        throw new SchemaOutdatedError(
          `The Bugtrail database is missing migrations (${missing.join(', ')}). ` +
            'Run migrate() from bugtrail-storage-d1 on it, then try again.',
        );
      }
    },

    async createProject({ id, name, createdAt }) {
      await db
        .prepare('INSERT INTO bugtrail_projects (id, name, created_at) VALUES (?, ?, ?)')
        .bind(id, name, createdAt)
        .run();
    },

    async createKey(key) {
      await db
        .prepare(
          `INSERT INTO bugtrail_project_keys
             (id, type, name, key_hash, project_ids, allowed_origins, created_at, expires_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          key.id,
          key.type,
          key.name,
          key.hash,
          JSON.stringify(key.projectIds),
          key.allowedOrigins && JSON.stringify(key.allowedOrigins),
          key.createdAt,
          key.expiresAt,
          key.revokedAt,
        )
        .run();
    },

    async findKeyByHash(hash) {
      const row = await db
        .prepare('SELECT * FROM bugtrail_project_keys WHERE key_hash = ?')
        .bind(hash)
        .first<KeyRow>();
      return row && toKey(row);
    },

    async recordEvent({ issue, event, maxEventsPerDay }) {
      const { projectId, id, occurredAt, receivedAt, payload } = event;
      const release = payload.release ?? null;
      const day = Math.floor(receivedAt / DAY_MS);
      const exists = 'SELECT 1 FROM bugtrail_events WHERE project_id = ?1 AND id = ?2';
      // True once the usage statement below has given this new event a place in the quota.
      const admitted = `NOT EXISTS (${exists}) AND EXISTS (
        SELECT 1 FROM bugtrail_usage WHERE project_id = ?1 AND day = ?3 AND last_event_id = ?2)`;

      // D1 runs a batch as one transaction, so counts and quota always match the stored events.
      const [existing, usage] = await db.batch([
        db.prepare(exists).bind(projectId, id),
        db
          .prepare(
            `INSERT INTO bugtrail_usage (project_id, day, stored, last_event_id)
             SELECT ?1, ?3, 1, ?2 WHERE NOT EXISTS (${exists})
             ON CONFLICT (project_id, day) DO UPDATE
               SET stored = stored + 1, last_event_id = excluded.last_event_id
               WHERE stored < ?4`,
          )
          .bind(projectId, id, day, maxEventsPerDay),
        db
          .prepare(
            `INSERT INTO bugtrail_issues
               (id, project_id, fingerprint, type, message, culprit, platform,
                first_release, last_release, first_seen, last_seen)
             SELECT ?4, ?1, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11, ?11 WHERE ${admitted}
             ON CONFLICT (project_id, fingerprint) DO NOTHING`,
          )
          .bind(
            projectId,
            id,
            day,
            issue.id,
            issue.fingerprint,
            issue.type,
            issue.message,
            issue.culprit,
            payload.platform,
            release,
            occurredAt,
          ),
        db
          .prepare(
            `UPDATE bugtrail_issues SET
               event_count = event_count + 1,
               first_release = CASE WHEN ?6 < first_seen THEN coalesce(?5, first_release)
                 ELSE coalesce(first_release, ?5) END,
               last_release = CASE WHEN ?6 >= last_seen THEN coalesce(?5, last_release)
                 ELSE coalesce(last_release, ?5) END,
               first_seen = min(first_seen, ?6),
               last_seen = max(last_seen, ?6)
             WHERE id = ?4 AND ${admitted}`,
          )
          .bind(projectId, id, day, issue.id, release, occurredAt),
        db
          .prepare(
            `INSERT INTO bugtrail_events
               (project_id, id, issue_id, occurred_at, received_at, payload)
             SELECT ?1, ?2, ?4, ?5, ?6, ?7 WHERE ${admitted}`,
          )
          .bind(projectId, id, day, issue.id, occurredAt, receivedAt, JSON.stringify(payload)),
      ]);
      if (existing?.results.length) return 'duplicate';
      return usage?.meta.changes ? 'stored' : 'over_quota';
    },

    async addDropped(projectId, day, count) {
      await db
        .prepare(
          `INSERT INTO bugtrail_usage (project_id, day, dropped) VALUES (?, ?, ?)
           ON CONFLICT (project_id, day) DO UPDATE SET dropped = dropped + excluded.dropped`,
        )
        .bind(projectId, day, count)
        .run();
    },

    async getUsage(projectId, day) {
      const row = await db
        .prepare('SELECT stored, dropped FROM bugtrail_usage WHERE project_id = ? AND day = ?')
        .bind(projectId, day)
        .first<Usage>();
      return row ?? { stored: 0, dropped: 0 };
    },

    async deleteExpired({ eventsBefore, issuesBefore, limit }) {
      const [events, issues] = await db.batch([
        db
          .prepare(
            `DELETE FROM bugtrail_events WHERE rowid IN (
               SELECT rowid FROM bugtrail_events WHERE received_at < ? LIMIT ?)`,
          )
          .bind(eventsBefore, limit),
        // Going through the projects lets this use the index on (project_id, last_seen).
        db
          .prepare(
            `DELETE FROM bugtrail_issues WHERE rowid IN (
               SELECT i.rowid FROM bugtrail_projects p
               CROSS JOIN bugtrail_issues i ON i.project_id = p.id AND i.last_seen < ?
               WHERE NOT EXISTS (SELECT 1 FROM bugtrail_events e WHERE e.issue_id = i.id)
               LIMIT ?)`,
          )
          .bind(issuesBefore, limit),
        db
          .prepare('DELETE FROM bugtrail_usage WHERE day < ?')
          .bind(Math.floor(issuesBefore / DAY_MS)),
      ]);
      return { events: events?.meta.changes ?? 0, issues: issues?.meta.changes ?? 0 };
    },

    async listProjects(ids) {
      const { results } = await db
        .prepare(
          `SELECT * FROM bugtrail_projects
           WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name, id`,
        )
        .bind(JSON.stringify(ids))
        .all<ProjectRow>();
      return results.map(toProject);
    },

    async listIssues(projectId, request) {
      const source = { table: 'bugtrail_issues', owner: 'project_id', time: 'last_seen' };
      const rows = await page<IssueRow>(source, projectId, request);
      return toPage(rows, request.limit, toIssue, (issue) => issue.lastSeen);
    },

    async getIssue(id) {
      const row = await db
        .prepare('SELECT * FROM bugtrail_issues WHERE id = ?')
        .bind(id)
        .first<IssueRow>();
      return row && toIssue(row);
    },

    async listEvents(issueId, request) {
      const source = { table: 'bugtrail_events', owner: 'issue_id', time: 'occurred_at' };
      const rows = await page<EventRow>(source, issueId, request);
      return toPage(rows, request.limit, toEvent, (event) => event.occurredAt);
    },

    async getEvent(id, projectIds) {
      const row = await db
        .prepare(
          `SELECT * FROM bugtrail_events
           WHERE project_id IN (SELECT value FROM json_each(?)) AND id = ? LIMIT 1`,
        )
        .bind(JSON.stringify(projectIds), id)
        .first<EventRow>();
      return row && toEvent(row);
    },
  };
}
