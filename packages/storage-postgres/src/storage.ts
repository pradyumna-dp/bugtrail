import {
  type EventFilter,
  type Issue,
  type IssueSort,
  type IssueState,
  type KeyRecord,
  type Page,
  type Project,
  type ProjectLimits,
  type RecordEventResult,
  SchemaOutdatedError,
  type StorageAdapter,
  type StoredEvent,
  type Usage,
} from 'bugtrail-core';
import { accountStorage } from './accounts.js';
import { alertStorage } from './alerts.js';
import { type PostgresDatabase, type Queries, toJson } from './database.js';
import { insightStorage } from './insights.js';
import { missingMigrations } from './migrate.js';
import { sourceMapStorage } from './source-maps.js';
import { statusStorage } from './statuses.js';

const DAY_MS = 86_400_000;

const KEY = `id, type, name, key_hash AS hash, public_key AS "publicKey",
  project_ids AS "projectIds", allowed_origins AS "allowedOrigins", allowed_apps AS "allowedApps",
  permissions, created_at AS "createdAt", expires_at AS "expiresAt", revoked_at AS "revokedAt"`;
const ISSUE = `id, project_id AS "projectId", fingerprint, type, message, culprit, status, platform,
  first_release AS "firstRelease", last_release AS "lastRelease", first_seen AS "firstSeen",
  last_seen AS "lastSeen", event_count AS "eventCount", user_count AS "userCount"`;
const EVENT = `id, project_id AS "projectId", issue_id AS "issueId", occurred_at AS "occurredAt",
  received_at AS "receivedAt", payload`;
const LIMITS = `max_events_per_day AS "maxEventsPerDay", event_days AS "eventDays",
  sample_percent AS "samplePercent", store_user_id AS "storeUserId", store_ip AS "storeIp"`;

const SORT_COLUMNS: Record<IssueSort, string> = {
  lastSeen: 'last_seen',
  firstSeen: 'first_seen',
  eventCount: 'event_count',
};

/** The events of project $1 that an EventFilter, given as $2 to $7, picks. */
const MATCHING = `project_id = $1
  AND ($2::text IS NULL OR payload ->> 'userId' = $2)
  AND ($3::text IS NULL OR payload ->> 'installId' = $3)
  AND ($4::text IS NULL OR position(lower($7) IN lower(payload::text)) > 0 AND EXISTS (
    SELECT FROM jsonb_path_query(
      payload::jsonb - 'eventId' - 'timestamp' - 'platform', '$.** ? (@.type() == "string")') t
    WHERE position(lower($4) IN lower(t #>> '{}')) > 0))
  AND received_at BETWEEN $5 AND $6`;
const matching = (projectId: string, { userId, installId, text, from, to }: EventFilter) => [
  projectId,
  userId ?? null,
  installId ?? null,
  text ?? null,
  from ?? 0,
  to ?? Number.MAX_SAFE_INTEGER,
  // The text as it is written in JSON. Most events do not have it anywhere, and looking for it there is
  // many times faster than going through every value.
  text === undefined ? null : toJson(text).slice(1, -1),
];

/** Leaves out the settings that a project does not have. */
const toLimits = (row: Record<keyof ProjectLimits, unknown>): ProjectLimits =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

type ProjectRow = Omit<Project, 'database'> & { database: string | null };
const toProject = ({ database, ...project }: ProjectRow): Project => ({
  ...project,
  ...(database !== null && { database }),
});

/** Takes a query that fetched one row more than the page, to learn whether another page follows. */
function toPage<T extends { id: string }>(
  rows: T[],
  limit: number,
  value: (item: T) => number,
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, next: rows.length > limit && last ? { value: value(last), id: last.id } : null };
}

/** Until the transaction ends, no event of this project is stored, and none of its issues changes. */
const lock = (tx: Queries, projectIds: string[]) =>
  tx.run('SELECT FROM bugtrail.projects WHERE id = ANY ($1) ORDER BY id FOR NO KEY UPDATE', [
    projectIds,
  ]);

/** Deletes issues and what belongs to them. Their events must be gone. */
async function deleteIssues(tx: Queries, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const table of ['status_changes', 'issue_facets', 'issue_users']) {
    await tx.run(`DELETE FROM bugtrail.${table} WHERE issue_id = ANY ($1)`, [ids]);
  }
  await tx.run('DELETE FROM bugtrail.counts WHERE scope = ANY ($1)', [
    ids.map((id) => `issue:${id}`),
  ]);
  await tx.run('DELETE FROM bugtrail.issues WHERE id = ANY ($1)', [ids]);
}

/**
 * Deletes the events that `picked` selects by project_id and id, counts their space as free, and
 * returns how many each issue lost. The projects must be locked.
 */
const deleteEventsSql = (picked: string) => `
  WITH picked AS MATERIALIZED (${picked}),
  gone AS (
    DELETE FROM bugtrail.events e USING picked p
    WHERE e.project_id = p.project_id AND e.id = p.id RETURNING e.project_id, e.issue_id, e.bytes),
  freed AS (
    UPDATE bugtrail.projects p SET event_bytes = greatest(0, p.event_bytes - g.bytes)
    FROM (SELECT project_id, sum(bytes) AS bytes FROM gone GROUP BY project_id) g
    WHERE p.id = g.project_id)
  SELECT issue_id AS "issueId", count(*) AS events FROM gone GROUP BY issue_id`;
type Lost = { issueId: string; events: number };
const sumOf = (lost: Lost[]) => lost.reduce((sum, { events }) => sum + events, 0);

/** Stores Bugtrail data in a Postgres database. Run migrate() on the database first. */
export function postgresStorage(db: PostgresDatabase): StorageAdapter {
  /** Bytes in use. The events count by their own size, because a file does not shrink on a delete. */
  async function size(): Promise<number | null> {
    const row = await db.first<{ bytes: number }>(
      `SELECT (SELECT coalesce(sum(event_bytes), 0) FROM bugtrail.projects)
         + coalesce(sum(pg_total_relation_size(c.oid)), 0) AS bytes
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'bugtrail' AND c.relkind = 'r' AND c.relname <> 'events'`,
    );
    return row?.bytes ?? null;
  }

  /**
   * Deletes the events that a query picks, which can be of many projects. The projects are locked
   * before any event is touched, as everywhere else: two cleanups would wait for each other otherwise.
   */
  const deletePicked = (picked: string, values: unknown[]) =>
    db.transaction(async (tx) => {
      const events = await tx.rows<{ project_id: string; id: string }>(picked, values);
      if (events.length === 0) return 0;
      const projectIds = events.map((event) => event.project_id);
      await lock(tx, [...new Set(projectIds)]);
      const lost = await tx.rows<Lost>(
        deleteEventsSql('SELECT * FROM unnest($1::text[], $2::text[]) u (project_id, id)'),
        [projectIds, events.map(({ id }) => id)],
      );
      return sumOf(lost);
    });

  return {
    ...accountStorage(db),
    ...statusStorage(db),
    ...insightStorage(db),
    ...sourceMapStorage(db),
    ...alertStorage(db),

    async checkSchema() {
      const missing = await missingMigrations(db);
      if (missing.length > 0) {
        throw new SchemaOutdatedError(
          `The Bugtrail database is missing migrations (${missing.join(', ')}). ` +
            'Run "bugtrail migrate", or migrate() from your storage package, then try again.',
        );
      }
    },

    getDatabaseSize: size,

    async deleteOldestEvents(limit) {
      const events = await deletePicked(
        'SELECT project_id, id FROM bugtrail.events ORDER BY received_at LIMIT $1',
        [limit],
      );
      return { events, bytes: await size() };
    },

    async createProject({ id, name, createdAt, database }) {
      await db.run(
        `INSERT INTO bugtrail.projects (id, name, created_at, database_name) VALUES ($1, $2, $3, $4)`,
        [id, name, createdAt, database ?? null],
      );
    },

    async createKey(key) {
      await db.run(
        `INSERT INTO bugtrail.project_keys
           (id, type, name, key_hash, public_key, project_ids,
            allowed_origins, allowed_apps, permissions, created_at, expires_at, revoked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          key.id,
          key.type,
          key.name,
          key.hash,
          key.publicKey,
          toJson(key.projectIds),
          key.allowedOrigins && toJson(key.allowedOrigins),
          key.allowedApps && toJson(key.allowedApps),
          key.permissions && toJson(key.permissions),
          key.createdAt,
          key.expiresAt,
          key.revokedAt,
        ],
      );
    },

    async addKeyProject(keyId, projectId) {
      await db.run(
        `UPDATE bugtrail.project_keys SET project_ids = project_ids || to_jsonb($2::text)
         WHERE id = $1 AND NOT project_ids ? $2`,
        [keyId, projectId],
      );
    },

    findKeyByHash: (hash) =>
      db.first<KeyRecord>(`SELECT ${KEY} FROM bugtrail.project_keys WHERE key_hash = $1`, [hash]),

    listKeys: () =>
      db.rows<KeyRecord>(`SELECT ${KEY} FROM bugtrail.project_keys ORDER BY created_at, id`),

    async revokeKey(id, revokedAt) {
      const revoked = await db.run(
        'UPDATE bugtrail.project_keys SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL',
        [id, revokedAt],
      );
      return revoked > 0;
    },

    async recordEvent({ issue, event, person, contentHash, repeatWindowMs, maxEventsPerDay }) {
      const { payload } = event;
      const row = await db.first<{
        result: RecordEventResult;
        isNew: boolean;
        status: string | null;
        resolvedAt: number | null;
        resolvedRelease: string | null;
        releaseFirstSeen: number | null;
      }>(
        `SELECT result, is_new AS "isNew", issue_status AS status,
           issue_resolved_at AS "resolvedAt", issue_resolved_release AS "resolvedRelease",
           release_first_seen AS "releaseFirstSeen"
         FROM bugtrail.record_event_1(
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
          event.projectId,
          event.id,
          event.occurredAt,
          event.receivedAt,
          toJson(payload),
          contentHash,
          repeatWindowMs,
          Math.min(maxEventsPerDay, Number.MAX_SAFE_INTEGER),
          issue.id,
          issue.fingerprint,
          issue.type,
          issue.message,
          issue.culprit,
          payload.platform,
          payload.release ?? null,
          payload.environment ?? null,
          person,
        ],
      );
      if (!row) throw new Error('The database did not say what happened to the event');
      const { result, isNew, status, ...state } = row;
      return {
        result,
        isNew,
        issue: status === null ? null : ({ status, ...state } as IssueState),
      };
    },

    async addDropped(projectId, day, count) {
      await db.run(
        `INSERT INTO bugtrail.usage AS u (project_id, day, dropped) VALUES ($1, $2, $3)
         ON CONFLICT (project_id, day) DO UPDATE SET dropped = u.dropped + excluded.dropped`,
        [projectId, day, count],
      );
    },

    async addSampled(projectId, day, count) {
      await db.run(
        `INSERT INTO bugtrail.usage AS u (project_id, day, sampled) VALUES ($1, $2, $3)
         ON CONFLICT (project_id, day) DO UPDATE SET sampled = u.sampled + excluded.sampled`,
        [projectId, day, count],
      );
    },

    async getUsage(projectId, day) {
      const row = await db.first<Usage>(
        `SELECT stored, repeated, dropped, sampled FROM bugtrail.usage
         WHERE project_id = $1 AND day = $2`,
        [projectId, day],
      );
      return row ?? { stored: 0, repeated: 0, dropped: 0, sampled: 0 };
    },

    async getProjectLimits(projectId) {
      const row = await db.first<Record<keyof ProjectLimits, unknown>>(
        `SELECT ${LIMITS} FROM bugtrail.projects WHERE id = $1`,
        [projectId],
      );
      return row && toLimits(row);
    },

    async setProjectLimits(projectId, own) {
      await db.run(
        `UPDATE bugtrail.projects SET max_events_per_day = $2, event_days = $3,
           sample_percent = $4, store_user_id = $5, store_ip = $6
         WHERE id = $1`,
        [
          projectId,
          own.maxEventsPerDay ?? null,
          own.eventDays ?? null,
          own.samplePercent ?? null,
          own.storeUserId ?? null,
          own.storeIp ?? null,
        ],
      );
    },

    async listProjectLimits() {
      const rows = await db.rows<Record<keyof ProjectLimits, unknown> & { projectId: string }>(
        `SELECT id AS "projectId", ${LIMITS} FROM bugtrail.projects
         WHERE num_nonnulls(max_events_per_day, event_days, sample_percent, store_user_id,
           store_ip) > 0`,
      );
      return rows.map(({ projectId, ...limits }) => ({ projectId, ...toLimits(limits) }));
    },

    async removeProjectKeys(projectId) {
      await db.transaction(async (tx) => {
        await tx.run(
          'UPDATE bugtrail.project_keys SET project_ids = project_ids - $1 WHERE project_ids ? $1',
          [projectId],
        );
        // One that sets up projects still has a use without any.
        await tx.run(
          `DELETE FROM bugtrail.project_keys
           WHERE project_ids = '[]' AND NOT coalesce(permissions, '[]') ? 'setup'`,
        );
      });
    },

    async deleteProject(projectId, limit) {
      // Keys first, so that nothing new arrives while the rest is deleted.
      await this.removeProjectKeys(projectId);
      const deleted = await deletePicked(
        'SELECT project_id, id FROM bugtrail.events WHERE project_id = $1 LIMIT $2',
        [projectId, limit],
      );
      if (deleted >= limit) return false;

      await db.transaction(async (tx) => {
        await lock(tx, [projectId]);
        const run = (sql: string) => tx.run(sql, [projectId]);
        const issues = 'SELECT id FROM bugtrail.issues WHERE project_id = $1';
        await run('DELETE FROM bugtrail.events WHERE project_id = $1');
        await run(`DELETE FROM bugtrail.status_changes WHERE issue_id IN (${issues})`);
        await run(`DELETE FROM bugtrail.issue_users WHERE issue_id IN (${issues})`);
        await run(`DELETE FROM bugtrail.counts WHERE scope IN
          (SELECT 'issue:' || id FROM bugtrail.issues WHERE project_id = $1)`);
        // ";" is the character after ":".
        await run(`DELETE FROM bugtrail.counts
          WHERE scope >= 'project:' || $1 || ':' AND scope < 'project:' || $1 || ';'`);
        for (const table of [
          'issue_facets',
          'issues',
          'repeats',
          'usage',
          'lost',
          'alert_channels',
          'alert_counts',
          'statuses',
          'source_maps',
          'project_roles',
        ]) {
          await run(`DELETE FROM bugtrail.${table} WHERE project_id = $1`);
        }
        await run('DELETE FROM bugtrail.projects WHERE id = $1');
      });
      return true;
    },

    async countEvents(projectId, filter) {
      const row = await db.first<{ events: number; issues: number }>(
        `SELECT count(*) AS events, count(DISTINCT issue_id) AS issues
         FROM bugtrail.events WHERE ${MATCHING}`,
        matching(projectId, filter),
      );
      return row ?? { events: 0, issues: 0 };
    },

    deleteEvents: (projectId, filter, limit) =>
      db.transaction(async (tx) => {
        await lock(tx, [projectId]);
        const touched = await tx.rows<Lost>(
          deleteEventsSql(`SELECT project_id, id FROM bugtrail.events WHERE ${MATCHING} LIMIT $8`),
          [...matching(projectId, filter), limit],
        );
        const events = sumOf(touched);
        const done = events < limit;
        if (events === 0) return { events, issues: 0, done };

        const ids = touched.map(({ issueId }) => issueId);
        // The title of an issue was the message of its first event, which may be gone now.
        await tx.run(
          `UPDATE bugtrail.issues i SET event_count = i.event_count - t.events,
             message = coalesce((SELECT e.payload -> 'error' ->> 'message' FROM bugtrail.events e
               WHERE e.issue_id = i.id ORDER BY e.occurred_at DESC LIMIT 1), i.message)
           FROM unnest($1::text[], $2::bigint[]) t (id, events) WHERE i.id = t.id`,
          [ids, touched.map((issue) => issue.events)],
        );
        const emptied = await tx.rows<{ id: string }>(
          `SELECT i.id FROM bugtrail.issues i WHERE i.id = ANY ($1)
             AND NOT EXISTS (SELECT FROM bugtrail.events e WHERE e.issue_id = i.id)`,
          [ids],
        );
        await deleteIssues(
          tx,
          emptied.map(({ id }) => id),
        );
        return { events, issues: emptied.length, done };
      }),

    async forgetPerson(projectId, person) {
      await db.transaction(async (tx) => {
        await lock(tx, [projectId]);
        await tx.run(
          `WITH gone AS (
             DELETE FROM bugtrail.issue_users u USING bugtrail.issues i
             WHERE i.id = u.issue_id AND i.project_id = $1 AND u.person = $2 RETURNING u.issue_id)
           UPDATE bugtrail.issues SET user_count = user_count - 1
           WHERE id IN (SELECT issue_id FROM gone)`,
          [projectId, person],
        );
      });
    },

    async deleteExpired({ now, eventsBefore, issuesBefore, limit }) {
      // Each project has its own age limit, or the one of the install.
      const events = await deletePicked(
        `SELECT e.project_id, e.id FROM bugtrail.projects p CROSS JOIN LATERAL (
             SELECT o.project_id, o.id FROM bugtrail.events o WHERE o.project_id = p.id
               AND o.received_at < coalesce($1::bigint - p.event_days::bigint * ${DAY_MS}, $2)
             LIMIT $3) e
           LIMIT $3`,
        [now, eventsBefore, limit],
      );

      // Going through the projects lets this use the index on (project_id, last_seen).
      const expired = await db.rows<{ id: string; projectId: string }>(
        `SELECT e.id, p.id AS "projectId" FROM bugtrail.projects p CROSS JOIN LATERAL (
           SELECT i.id FROM bugtrail.issues i WHERE i.project_id = p.id AND i.last_seen < $1
             AND NOT EXISTS (SELECT FROM bugtrail.events o WHERE o.issue_id = i.id)
           ORDER BY i.last_seen, i.id LIMIT $2) e
         LIMIT $2`,
        [issuesBefore, limit],
      );
      let issues = 0;
      if (expired.length > 0) {
        issues = await db.transaction(async (tx) => {
          await lock(tx, [...new Set(expired.map(({ projectId }) => projectId))]);
          // Looked at again, because an event may have come in before the lock.
          const still = await tx.rows<{ id: string }>(
            `SELECT i.id FROM bugtrail.issues i WHERE i.id = ANY ($1) AND i.last_seen < $2
               AND NOT EXISTS (SELECT FROM bugtrail.events e WHERE e.issue_id = i.id)`,
            [expired.map(({ id }) => id), issuesBefore],
          );
          await deleteIssues(
            tx,
            still.map(({ id }) => id),
          );
          return still.length;
        });
      }

      await db.run('DELETE FROM bugtrail.repeats WHERE day < $1', [
        Math.floor(eventsBefore / DAY_MS),
      ]);
      await db.run('DELETE FROM bugtrail.usage WHERE day < $1', [
        Math.floor(issuesBefore / DAY_MS),
      ]);
      await db.run('DELETE FROM bugtrail.source_maps WHERE used_at < $1', [issuesBefore]);
      return { events, issues };
    },

    async listProjects(ids) {
      const rows = await db.rows<ProjectRow>(
        `SELECT id, name, created_at AS "createdAt", database_name AS "database"
         FROM bugtrail.projects WHERE $1::text[] IS NULL OR id = ANY ($1) ORDER BY name, id`,
        [ids === 'all' ? null : ids],
      );
      return rows.map(toProject);
    },

    async listIssues(projectId, query) {
      const { after, limit, sort = 'lastSeen' } = query;
      const column = SORT_COLUMNS[sort];
      const rows = await db.rows<Issue>(
        `SELECT ${ISSUE} FROM bugtrail.issues i WHERE project_id = $1
           AND ($2::bigint IS NULL OR (${column}, id) < ($2, $3))
           AND ($4::text[] IS NULL OR status = ANY ($4))
           AND ($5::text IS NULL OR platform = $5)
           AND ($6::text IS NULL OR EXISTS (SELECT FROM bugtrail.issue_facets f
             WHERE f.issue_id = i.id AND f.kind = 'release' AND f.value = $6))
           AND ($7::text IS NULL OR EXISTS (SELECT FROM bugtrail.issue_facets f
             WHERE f.issue_id = i.id AND f.kind = 'environment' AND f.value = $7))
           AND ($8::text IS NULL OR position(lower($8) IN
             lower(type || ': ' || message || ' ' || coalesce(culprit, ''))) > 0)
         ORDER BY ${column} DESC, id DESC LIMIT $9`,
        [
          projectId,
          after?.value ?? null,
          after?.id ?? null,
          query.statuses ?? null,
          query.platform ?? null,
          query.release ?? null,
          query.environment ?? null,
          query.text ?? null,
          limit + 1,
        ],
      );
      return toPage(rows, limit, (issue) => issue[sort]);
    },

    getIssue: (id) => db.first<Issue>(`SELECT ${ISSUE} FROM bugtrail.issues WHERE id = $1`, [id]),

    async listEvents(issueId, { limit, after }) {
      const rows = await db.rows<StoredEvent>(
        `SELECT ${EVENT} FROM bugtrail.events WHERE issue_id = $1
           AND ($2::bigint IS NULL OR (occurred_at, id) < ($2, $3))
         ORDER BY occurred_at DESC, id DESC LIMIT $4`,
        [issueId, after?.value ?? null, after?.id ?? null, limit + 1],
      );
      return toPage(rows, limit, (event) => event.occurredAt);
    },

    getEvent: (id, projectIds) =>
      db.first<StoredEvent>(
        `SELECT ${EVENT} FROM bugtrail.events
         WHERE id = $2 AND project_id = ANY (coalesce($1::text[],
           ARRAY(SELECT p.id::text FROM bugtrail.projects p)))
         LIMIT 1`,
        [projectIds === 'all' ? null : projectIds, id],
      ),
  };
}
