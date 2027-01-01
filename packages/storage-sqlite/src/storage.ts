import {
  type AgentPermission,
  type BugtrailEvent,
  type EventFilter,
  type Issue,
  type IssueSort,
  type IssueState,
  type KeyRecord,
  type KeyType,
  type Page,
  type PageRequest,
  type Platform,
  type Project,
  type ProjectLimits,
  SchemaOutdatedError,
  type StorageAdapter,
  type StoredEvent,
  type Usage,
} from 'bugtrail-core';
import { accountStorage } from './accounts.js';
import { alertStorage } from './alerts.js';
import type { SqliteDatabase } from './database.js';
import { insightStorage } from './insights.js';
import { missingMigrations } from './migrate.js';
import { sourceMapStorage } from './source-maps.js';
import { statusStorage } from './statuses.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const LIMIT_COLUMNS = 'max_events_per_day, event_days, sample_percent, store_user_id, store_ip';

/** The events of project ?1 that an EventFilter, given as ?2 to ?6, picks. */
const MATCHING = `project_id = ?1
  AND (?2 IS NULL OR json_extract(payload, '$.userId') = ?2)
  AND (?3 IS NULL OR json_extract(payload, '$.installId') = ?3)
  AND (?4 IS NULL OR EXISTS (SELECT 1 FROM json_tree(payload)
    WHERE type = 'text' AND coalesce(key, '') NOT IN ('eventId', 'timestamp', 'platform')
      AND instr(lower(atom), lower(?4)) > 0))
  AND received_at BETWEEN ?5 AND ?6`;
const matching = (projectId: string, { userId, installId, text, from, to }: EventFilter) => [
  projectId,
  userId ?? null,
  installId ?? null,
  text ?? null,
  from ?? 0,
  to ?? Number.MAX_SAFE_INTEGER,
];

interface LimitsRow {
  max_events_per_day: number | null;
  event_days: number | null;
  sample_percent: number | null;
  store_user_id: number | null;
  store_ip: number | null;
}
const toLimits = (row: LimitsRow): ProjectLimits => ({
  ...(row.max_events_per_day !== null && { maxEventsPerDay: row.max_events_per_day }),
  ...(row.event_days !== null && { eventDays: row.event_days }),
  ...(row.sample_percent !== null && { samplePercent: row.sample_percent }),
  ...(row.store_user_id !== null && { storeUserId: row.store_user_id === 1 }),
  ...(row.store_ip !== null && { storeIp: row.store_ip === 1 }),
});

interface ProjectRow {
  id: string;
  name: string;
  created_at: number;
  database_name: string | null;
}

interface KeyRow {
  id: string;
  type: string;
  name: string;
  key_hash: string;
  public_key: string | null;
  project_ids: string;
  allowed_origins: string | null;
  allowed_apps: string | null;
  permissions: string | null;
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
  user_count: number;
}

interface EventRow {
  project_id: string;
  id: string;
  issue_id: string;
  occurred_at: number;
  received_at: number;
  payload: string;
}

const SORT_COLUMNS: Record<IssueSort, string> = {
  lastSeen: 'last_seen',
  firstSeen: 'first_seen',
  eventCount: 'event_count',
};

const toProject = (row: ProjectRow): Project => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
  ...(row.database_name !== null && { database: row.database_name }),
});

const toKey = (row: KeyRow): KeyRecord => ({
  id: row.id,
  type: row.type as KeyType,
  name: row.name,
  hash: row.key_hash,
  publicKey: row.public_key,
  projectIds: JSON.parse(row.project_ids) as string[],
  allowedOrigins:
    row.allowed_origins === null ? null : (JSON.parse(row.allowed_origins) as string[]),
  allowedApps: row.allowed_apps === null ? null : (JSON.parse(row.allowed_apps) as string[]),
  permissions: row.permissions === null ? null : (JSON.parse(row.permissions) as AgentPermission[]),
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
  userCount: row.user_count,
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
  value: (item: T) => number,
): Page<T> {
  const items = rows.slice(0, limit).map(convert);
  const last = items.at(-1);
  return { items, next: rows.length > limit && last ? { value: value(last), id: last.id } : null };
}

/** Stores Bugtrail data in a SQLite database. Run migrate() on the database first. */
export function sqliteStorage(db: SqliteDatabase): StorageAdapter {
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
      .bind(ownerId, ...(after ? [after.value, after.id] : []), limit + 1)
      .all<Row>();
    return results;
  }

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

    async getDatabaseSize() {
      if (db.size) return db.size();
      // D1 reports the size with the result of every query.
      const { meta } = await db.prepare('SELECT 1').run();
      return meta.size_after ?? null;
    },

    async deleteOldestEvents(limit) {
      const { meta } = await db
        .prepare(
          `DELETE FROM bugtrail_events WHERE rowid IN (
             SELECT rowid FROM bugtrail_events ORDER BY received_at LIMIT ?)`,
        )
        .bind(limit)
        .run();
      // Freed space does not count as used, so this is already smaller.
      const bytes = meta.size_after ?? (await db.size?.()) ?? null;
      return { events: meta.changes, bytes };
    },

    async createProject({ id, name, createdAt, database }) {
      await db
        .prepare(
          `INSERT INTO bugtrail_projects (id, name, created_at, database_name)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(id, name, createdAt, database ?? null)
        .run();
    },

    async createKey(key) {
      await db
        .prepare(
          `INSERT INTO bugtrail_project_keys
             (id, type, name, key_hash, public_key, project_ids,
              allowed_origins, allowed_apps, permissions, created_at, expires_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          key.id,
          key.type,
          key.name,
          key.hash,
          key.publicKey,
          JSON.stringify(key.projectIds),
          key.allowedOrigins && JSON.stringify(key.allowedOrigins),
          key.allowedApps && JSON.stringify(key.allowedApps),
          key.permissions && JSON.stringify(key.permissions),
          key.createdAt,
          key.expiresAt,
          key.revokedAt,
        )
        .run();
    },

    async addKeyProject(keyId, projectId) {
      await db
        .prepare(
          `UPDATE bugtrail_project_keys SET project_ids = json_insert(project_ids, '$[#]', ?2)
           WHERE id = ?1
             AND NOT EXISTS (SELECT 1 FROM json_each(project_ids) WHERE value = ?2)`,
        )
        .bind(keyId, projectId)
        .run();
    },

    async findKeyByHash(hash) {
      const row = await db
        .prepare('SELECT * FROM bugtrail_project_keys WHERE key_hash = ?')
        .bind(hash)
        .first<KeyRow>();
      return row && toKey(row);
    },

    async listKeys() {
      const { results } = await db
        .prepare('SELECT * FROM bugtrail_project_keys ORDER BY created_at, id')
        .all<KeyRow>();
      return results.map(toKey);
    },

    async revokeKey(id, revokedAt) {
      const { meta } = await db
        .prepare(
          'UPDATE bugtrail_project_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
        )
        .bind(revokedAt, id)
        .run();
      return meta.changes > 0;
    },

    async recordEvent({ issue, event, person, contentHash, repeatWindowMs, maxEventsPerDay }) {
      const { projectId, id, occurredAt, receivedAt, payload } = event;
      const day = Math.floor(receivedAt / DAY_MS);
      // Every statement below starts with these parameters, as ?1 to ?6.
      const common = [
        projectId,
        id,
        day,
        contentHash,
        receivedAt - repeatWindowMs,
        receivedAt + repeatWindowMs,
      ];
      const isKnown = `(
        EXISTS (SELECT 1 FROM bugtrail_events WHERE project_id = ?1 AND id = ?2) OR
        EXISTS (SELECT 1 FROM bugtrail_repeats
          WHERE day IN (?3, ?3 - 1) AND project_id = ?1 AND event_id = ?2))`;
      const repeat = `EXISTS (SELECT 1 FROM bugtrail_events
        WHERE project_id = ?1 AND content_hash = ?4 AND received_at BETWEEN ?5 AND ?6)`;
      // An event still on its way when its project is deleted must not come back.
      const hasProject = 'EXISTS (SELECT 1 FROM bugtrail_projects WHERE id = ?1)';
      // True once a usage statement below has given this new event a place in the quota.
      const admitted = `NOT ${isKnown} AND EXISTS (SELECT 1 FROM bugtrail_usage
        WHERE project_id = ?1 AND day = ?3 AND last_event_id = ?2)`;

      const claim = (column: 'stored' | 'repeated', condition: string) =>
        db
          .prepare(
            `INSERT INTO bugtrail_usage (project_id, day, ${column}, last_event_id)
             SELECT ?1, ?3, 1, ?2 WHERE NOT ${isKnown} AND ${hasProject} AND ${condition}
             ON CONFLICT (project_id, day) DO UPDATE
               SET ${column} = ${column} + 1, last_event_id = excluded.last_event_id
               WHERE ${column} < ?7`,
          )
          .bind(...common, maxEventsPerDay);

      // A batch is one transaction, so counts and quota always match the stored events.
      const results = await db.batch<
        { known: number; repeat: number; project: number } & IssueState
      >([
        db
          .prepare(`SELECT ${isKnown} AS known, ${repeat} AS repeat, ${hasProject} AS project`)
          .bind(...common),
        claim('stored', `NOT ${repeat}`),
        claim('repeated', repeat),
        db
          .prepare(
            `INSERT INTO bugtrail_issues
               (id, project_id, fingerprint, type, message, culprit, platform,
                first_release, last_release, first_seen, last_seen)
             SELECT ?7, ?1, ?8, ?9, ?10, ?11, ?12, ?13, ?13, ?14, ?14 WHERE ${admitted}
             ON CONFLICT (project_id, fingerprint) DO NOTHING`,
          )
          .bind(
            ...common,
            issue.id,
            issue.fingerprint,
            issue.type,
            issue.message,
            issue.culprit,
            payload.platform,
            payload.release ?? null,
            occurredAt,
          ),
        db
          .prepare(
            `UPDATE bugtrail_issues SET
               event_count = event_count + 1,
               user_count = user_count + (?10 IS NOT NULL AND NOT EXISTS (
                 SELECT 1 FROM bugtrail_issue_users WHERE issue_id = ?7 AND person = ?10)),
               first_release = CASE WHEN ?9 < first_seen THEN coalesce(?8, first_release)
                 ELSE coalesce(first_release, ?8) END,
               last_release = CASE WHEN ?9 >= last_seen THEN coalesce(?8, last_release)
                 ELSE coalesce(last_release, ?8) END,
               first_seen = min(first_seen, ?9),
               last_seen = max(last_seen, ?9)
             WHERE id = ?7 AND ${admitted}`,
          )
          .bind(...common, issue.id, payload.release ?? null, occurredAt, person),
        // After counting, which looks whether the person is new.
        db
          .prepare(
            `INSERT INTO bugtrail_issue_users (issue_id, person)
             SELECT ?7, ?8 WHERE ?8 IS NOT NULL AND ${admitted} ON CONFLICT DO NOTHING`,
          )
          .bind(...common, issue.id, person),
        db
          .prepare(
            `INSERT INTO bugtrail_issue_facets (issue_id, kind, value, project_id, first_seen)
             SELECT ?7, column1, column2, ?1, ?8 FROM (VALUES ('release', ?9), ('environment', ?10))
             WHERE column2 IS NOT NULL AND ${admitted}
             ON CONFLICT DO NOTHING`,
          )
          .bind(
            ...common,
            issue.id,
            receivedAt,
            payload.release ?? null,
            payload.environment ?? null,
          ),
        db
          .prepare(
            `INSERT INTO bugtrail_counts (scope, hour, count)
             SELECT column1, ?7, 1 FROM (VALUES (?8), (?9)) WHERE ${admitted}
             ON CONFLICT (scope, hour) DO UPDATE SET count = count + 1`,
          )
          .bind(
            ...common,
            Math.floor(occurredAt / HOUR_MS),
            `issue:${issue.id}`,
            `project:${projectId}:${payload.platform}`,
          ),
        // Before the event itself is stored, because it would then count as its own repeat.
        db
          .prepare(
            `INSERT INTO bugtrail_repeats (day, project_id, event_id)
             SELECT ?3, ?1, ?2 WHERE ${admitted} AND ${repeat}`,
          )
          .bind(...common),
        // A repeat is known by now, so this stores only events that are not.
        db
          .prepare(
            `INSERT INTO bugtrail_events
               (project_id, id, issue_id, occurred_at, received_at, payload, content_hash)
             SELECT ?1, ?2, ?7, ?8, ?9, ?10, ?4 WHERE ${admitted}`,
          )
          .bind(...common, issue.id, occurredAt, receivedAt, JSON.stringify(payload)),
        db
          .prepare(
            `SELECT status, resolved_at AS resolvedAt, resolved_release AS resolvedRelease,
               (SELECT first_seen FROM bugtrail_issue_facets
                WHERE issue_id = ?1 AND kind = 'release' AND value = ?2) AS releaseFirstSeen
             FROM bugtrail_issues WHERE id = ?1`,
          )
          .bind(issue.id, payload.release ?? null),
      ]);

      const [before, stored, repeated, created] = results;
      const known = before?.results[0];
      const result = !known?.project
        ? 'no_project'
        : known.known
          ? 'duplicate'
          : stored?.meta.changes
            ? 'stored'
            : repeated?.meta.changes
              ? 'repeated'
              : known?.repeat
                ? 'over_repeat_quota'
                : 'over_quota';
      const isNew = (created?.meta.changes ?? 0) > 0;
      return { result, issue: results.at(-1)?.results[0] ?? null, isNew };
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

    async addSampled(projectId, day, count) {
      await db
        .prepare(
          `INSERT INTO bugtrail_usage (project_id, day, sampled) VALUES (?, ?, ?)
           ON CONFLICT (project_id, day) DO UPDATE SET sampled = sampled + excluded.sampled`,
        )
        .bind(projectId, day, count)
        .run();
    },

    async getUsage(projectId, day) {
      const row = await db
        .prepare(
          `SELECT stored, repeated, dropped, sampled FROM bugtrail_usage
           WHERE project_id = ? AND day = ?`,
        )
        .bind(projectId, day)
        .first<Usage>();
      return row ?? { stored: 0, repeated: 0, dropped: 0, sampled: 0 };
    },

    async getProjectLimits(projectId) {
      const row = await db
        .prepare(`SELECT ${LIMIT_COLUMNS} FROM bugtrail_projects WHERE id = ?`)
        .bind(projectId)
        .first<LimitsRow>();
      return row && toLimits(row);
    },

    async setProjectLimits(projectId, own) {
      const flag = (value: boolean | undefined) => (value === undefined ? null : Number(value));
      await db
        .prepare(
          `UPDATE bugtrail_projects SET max_events_per_day = ?, event_days = ?, sample_percent = ?,
             store_user_id = ?, store_ip = ?
           WHERE id = ?`,
        )
        .bind(
          own.maxEventsPerDay ?? null,
          own.eventDays ?? null,
          own.samplePercent ?? null,
          flag(own.storeUserId),
          flag(own.storeIp),
          projectId,
        )
        .run();
    },

    async listProjectLimits() {
      const { results } = await db
        .prepare(
          `SELECT id, ${LIMIT_COLUMNS} FROM bugtrail_projects
           WHERE coalesce(max_events_per_day, event_days, sample_percent, store_user_id, store_ip)
             IS NOT NULL`,
        )
        .all<LimitsRow & { id: string }>();
      return results.map((row) => ({ projectId: row.id, ...toLimits(row) }));
    },

    async removeProjectKeys(projectId) {
      const run = (sql: string) => db.prepare(sql).bind(projectId);
      await db.batch([
        run(`UPDATE bugtrail_project_keys SET project_ids =
               (SELECT json_group_array(value) FROM json_each(project_ids) WHERE value <> ?1)
             WHERE EXISTS (SELECT 1 FROM json_each(project_ids) WHERE value = ?1)`),
        // One that sets up projects still has a use without any.
        db.prepare(
          `DELETE FROM bugtrail_project_keys WHERE project_ids = '[]' AND NOT EXISTS
             (SELECT 1 FROM json_each(coalesce(permissions, '[]')) WHERE value = 'setup')`,
        ),
      ]);
    },

    async deleteProject(projectId, limit) {
      const run = (sql: string) => db.prepare(sql).bind(projectId);
      // Keys first, so that nothing new arrives while the rest is deleted.
      await this.removeProjectKeys(projectId);
      const { meta } = await db
        .prepare(
          `DELETE FROM bugtrail_events WHERE rowid IN (
             SELECT rowid FROM bugtrail_events WHERE project_id = ? LIMIT ?)`,
        )
        .bind(projectId, limit)
        .run();
      if (meta.changes >= limit) return false;

      const issues = 'SELECT id FROM bugtrail_issues WHERE project_id = ?1';
      await db.batch([
        run('DELETE FROM bugtrail_events WHERE project_id = ?1'),
        run(`DELETE FROM bugtrail_status_changes WHERE issue_id IN (${issues})`),
        run(`DELETE FROM bugtrail_counts
             WHERE scope IN (SELECT 'issue:' || id FROM bugtrail_issues WHERE project_id = ?1)`),
        // ";" is the character after ":".
        run(`DELETE FROM bugtrail_counts
             WHERE scope >= 'project:' || ?1 || ':' AND scope < 'project:' || ?1 || ';'`),
        run('DELETE FROM bugtrail_issue_facets WHERE project_id = ?1'),
        run(`DELETE FROM bugtrail_issue_users WHERE issue_id IN (${issues})`),
        run('DELETE FROM bugtrail_issues WHERE project_id = ?1'),
        run('DELETE FROM bugtrail_repeats WHERE project_id = ?1'),
        run('DELETE FROM bugtrail_usage WHERE project_id = ?1'),
        run('DELETE FROM bugtrail_lost WHERE project_id = ?1'),
        run('DELETE FROM bugtrail_alert_channels WHERE project_id = ?1'),
        run('DELETE FROM bugtrail_alert_counts WHERE project_id = ?1'),
        run('DELETE FROM bugtrail_statuses WHERE project_id = ?1'),
        run(`DELETE FROM bugtrail_source_map_parts WHERE map_id IN
               (SELECT id FROM bugtrail_source_maps WHERE project_id = ?1)`),
        run('DELETE FROM bugtrail_source_maps WHERE project_id = ?1'),
        run('DELETE FROM bugtrail_project_roles WHERE project_id = ?1'),
        run('DELETE FROM bugtrail_projects WHERE id = ?1'),
      ]);
      return true;
    },

    async countEvents(projectId, filter) {
      const row = await db
        .prepare(
          `SELECT count(*) AS events, count(DISTINCT issue_id) AS issues
           FROM bugtrail_events WHERE ${MATCHING}`,
        )
        .bind(...matching(projectId, filter))
        .first<{ events: number; issues: number }>();
      return row ?? { events: 0, issues: 0 };
    },

    async deleteEvents(projectId, filter, limit) {
      const { results } = await db
        .prepare(
          `SELECT rowid AS row, issue_id AS issueId FROM bugtrail_events
           WHERE ${MATCHING} LIMIT ?7`,
        )
        .bind(...matching(projectId, filter), limit)
        .all<{ row: number; issueId: string }>();
      const done = results.length < limit;
      if (results.length === 0) return { events: 0, issues: 0, done };

      const issues = JSON.stringify([...new Set(results.map((match) => match.issueId))]);
      const listed = 'SELECT value FROM json_each(?1)';
      const emptied = `${listed} WHERE NOT EXISTS
        (SELECT 1 FROM bugtrail_events e WHERE e.issue_id = value)`;
      const run = (sql: string) => db.prepare(sql).bind(issues);
      const rows = JSON.stringify(results.map((match) => match.row));
      const [, events, , , , , , removed] = await db.batch([
        // While the events are still there to count.
        db
          .prepare(
            `UPDATE bugtrail_issues SET event_count = event_count -
               (SELECT count(*) FROM bugtrail_events e WHERE e.issue_id = bugtrail_issues.id
                AND e.rowid IN (SELECT value FROM json_each(?2)))
             WHERE id IN (${listed})`,
          )
          .bind(issues, rows),
        db.prepare(`DELETE FROM bugtrail_events WHERE rowid IN (${listed})`).bind(rows),
        // The title of an issue was the message of its first event, which may be gone now.
        run(`UPDATE bugtrail_issues SET message = coalesce(
               (SELECT json_extract(payload, '$.error.message') FROM bugtrail_events e
                WHERE e.issue_id = bugtrail_issues.id ORDER BY occurred_at DESC LIMIT 1), message)
             WHERE id IN (${listed})`),
        run(`DELETE FROM bugtrail_status_changes WHERE issue_id IN (${emptied})`),
        run(`DELETE FROM bugtrail_issue_facets WHERE issue_id IN (${emptied})`),
        run(`DELETE FROM bugtrail_issue_users WHERE issue_id IN (${emptied})`),
        run(`DELETE FROM bugtrail_counts
             WHERE scope IN (SELECT 'issue:' || value FROM (${emptied}))`),
        run(`DELETE FROM bugtrail_issues WHERE id IN (${emptied})`),
      ]);
      return { events: events?.meta.changes ?? 0, issues: removed?.meta.changes ?? 0, done };
    },

    async forgetPerson(projectId, person) {
      const affected = `SELECT i.id FROM bugtrail_issues i
        JOIN bugtrail_issue_users u ON u.issue_id = i.id AND u.person = ?2
        WHERE i.project_id = ?1`;
      await db.batch([
        db
          .prepare(
            `UPDATE bugtrail_issues SET user_count = user_count - 1 WHERE id IN (${affected})`,
          )
          .bind(projectId, person),
        db
          .prepare(
            `DELETE FROM bugtrail_issue_users WHERE person = ?2 AND issue_id IN (${affected})`,
          )
          .bind(projectId, person),
      ]);
    },

    async deleteExpired({ now, eventsBefore, issuesBefore, limit }) {
      // Going through the projects lets this use the index on (project_id, last_seen).
      const expired = `SELECT i.id FROM bugtrail_projects p
        CROSS JOIN bugtrail_issues i ON i.project_id = p.id AND i.last_seen < ?1
        WHERE NOT EXISTS (SELECT 1 FROM bugtrail_events e WHERE e.issue_id = i.id)
        ORDER BY p.id, i.last_seen, i.id LIMIT ?2`;
      const deleteExpiredFrom = (table: string, column: string) =>
        db
          .prepare(`DELETE FROM ${table} WHERE ${column} IN (${expired})`)
          .bind(issuesBefore, limit);

      const [events, , , , , issues] = await db.batch([
        // Each project has its own age limit, or the one of the install.
        db
          .prepare(
            `DELETE FROM bugtrail_events WHERE rowid IN (
               SELECT e.rowid FROM bugtrail_projects p
               CROSS JOIN bugtrail_events e ON e.project_id = p.id
                 AND e.received_at < coalesce(?1 - p.event_days * ${DAY_MS}, ?2)
               LIMIT ?3)`,
          )
          .bind(now, eventsBefore, limit),
        deleteExpiredFrom('bugtrail_status_changes', 'issue_id'),
        deleteExpiredFrom('bugtrail_issue_facets', 'issue_id'),
        deleteExpiredFrom('bugtrail_issue_users', 'issue_id'),
        db
          .prepare(
            `DELETE FROM bugtrail_counts
             WHERE scope IN (SELECT 'issue:' || id FROM (${expired}))`,
          )
          .bind(issuesBefore, limit),
        deleteExpiredFrom('bugtrail_issues', 'id'),
        db
          .prepare('DELETE FROM bugtrail_repeats WHERE day < ?')
          .bind(Math.floor(eventsBefore / DAY_MS)),
        db
          .prepare('DELETE FROM bugtrail_usage WHERE day < ?')
          .bind(Math.floor(issuesBefore / DAY_MS)),
        db
          .prepare(
            `DELETE FROM bugtrail_source_map_parts WHERE map_id IN
               (SELECT id FROM bugtrail_source_maps WHERE used_at < ?)`,
          )
          .bind(issuesBefore),
        db.prepare('DELETE FROM bugtrail_source_maps WHERE used_at < ?').bind(issuesBefore),
      ]);
      return { events: events?.meta.changes ?? 0, issues: issues?.meta.changes ?? 0 };
    },

    async listProjects(ids) {
      const { results } = await db
        .prepare(
          `SELECT * FROM bugtrail_projects
           WHERE ?1 IS NULL OR id IN (SELECT value FROM json_each(?1)) ORDER BY name, id`,
        )
        .bind(ids === 'all' ? null : JSON.stringify(ids))
        .all<ProjectRow>();
      return results.map(toProject);
    },

    async listIssues(projectId, query) {
      const { after, limit, sort = 'lastSeen' } = query;
      const column = SORT_COLUMNS[sort];
      const { results } = await db
        .prepare(
          `SELECT * FROM bugtrail_issues i WHERE project_id = ?1
             AND (?2 IS NULL OR (${column}, id) < (?2, ?3))
             AND (?4 IS NULL OR status IN (SELECT value FROM json_each(?4)))
             AND (?5 IS NULL OR platform = ?5)
             AND (?6 IS NULL OR EXISTS (SELECT 1 FROM bugtrail_issue_facets f
               WHERE f.issue_id = i.id AND f.kind = 'release' AND f.value = ?6))
             AND (?7 IS NULL OR EXISTS (SELECT 1 FROM bugtrail_issue_facets f
               WHERE f.issue_id = i.id AND f.kind = 'environment' AND f.value = ?7))
             AND (?8 IS NULL OR
               instr(lower(type || ': ' || message || ' ' || coalesce(culprit, '')), lower(?8)) > 0)
           ORDER BY ${column} DESC, id DESC LIMIT ?9`,
        )
        .bind(
          projectId,
          after?.value ?? null,
          after?.id ?? null,
          query.statuses ? JSON.stringify(query.statuses) : null,
          query.platform ?? null,
          query.release ?? null,
          query.environment ?? null,
          query.text ?? null,
          limit + 1,
        )
        .all<IssueRow>();
      return toPage(results, limit, toIssue, (issue) => issue[sort]);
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
           WHERE id = ?2 AND project_id IN (
             SELECT value FROM json_each(?1)
             UNION ALL SELECT id FROM bugtrail_projects WHERE ?1 IS NULL)
           LIMIT 1`,
        )
        .bind(projectIds === 'all' ? null : JSON.stringify(projectIds), id)
        .first<EventRow>();
      return row && toEvent(row);
    },
  };
}
