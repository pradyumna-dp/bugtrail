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
import { type MysqlDatabase, type Queries, toJson, tuples } from './database.js';
import { insightStorage } from './insights.js';
import { missingMigrations } from './migrate.js';
import { sourceMapStorage } from './source-maps.js';
import { statusStorage } from './statuses.js';

const DAY_MS = 86_400_000;
/** How many projects one statement looks for old events in. */
const PROJECTS_AT_ONCE = 50;

const KEY = `id, type, name, key_hash AS hash, public_key AS publicKey,
  project_ids AS projectIds, allowed_origins AS allowedOrigins, allowed_apps AS allowedApps,
  permissions, created_at AS createdAt, expires_at AS expiresAt, revoked_at AS revokedAt`;
const ISSUE = `id, project_id AS projectId, fingerprint, type, message, culprit, status, platform,
  first_release AS firstRelease, last_release AS lastRelease, first_seen AS firstSeen,
  last_seen AS lastSeen, event_count AS eventCount, user_count AS userCount`;
const EVENT = `id, project_id AS projectId, issue_id AS issueId, occurred_at AS occurredAt,
  received_at AS receivedAt, payload`;
const LIMITS = `max_events_per_day AS maxEventsPerDay, event_days AS eventDays,
  sample_percent AS samplePercent, store_user_id AS storeUserId, store_ip AS storeIp`;

const SORT_COLUMNS: Record<IssueSort, string> = {
  lastSeen: 'last_seen',
  firstSeen: 'first_seen',
  eventCount: 'event_count',
};

/** Lists are stored as JSON. */
const LISTS = ['projectIds', 'allowedOrigins', 'allowedApps', 'permissions'] as const;
type KeyRow = Omit<KeyRecord, (typeof LISTS)[number]> & Record<(typeof LISTS)[number], string>;
const toKey = (row: KeyRow) =>
  ({
    ...row,
    ...Object.fromEntries(LISTS.map((list) => [list, row[list] && JSON.parse(row[list])])),
  }) as unknown as KeyRecord;

type EventRow = Omit<StoredEvent, 'payload'> & { payload: string };
const toEvent = (row: EventRow): StoredEvent => ({ ...row, payload: JSON.parse(row.payload) });

type LimitsRow = Record<keyof ProjectLimits, number | null>;
/** Leaves out the settings that a project does not have. */
const toLimits = (row: LimitsRow): ProjectLimits =>
  Object.fromEntries(
    Object.entries(row)
      .filter(([, value]) => value !== null)
      .map(([name, value]) => [name, /^store/.test(name) ? value === 1 : value]),
  );

/** The events of a project that a filter picks, as the end of a statement. */
function matching(
  projectId: string,
  { userId, installId, text, from, to }: EventFilter,
): { where: string; values: unknown[] } {
  const where = ['project_id = ?', 'received_at BETWEEN ? AND ?'];
  const values: unknown[] = [projectId, from ?? 0, to ?? Number.MAX_SAFE_INTEGER];
  for (const [name, value] of Object.entries({ userId, installId })) {
    if (value === undefined) continue;
    // First as it is written in JSON, because reading the JSON of every event is slow.
    where.push('instr(payload, ?) > 0', `json_unquote(json_extract(payload, '$.${name}')) = ?`);
    values.push(toJson({ [name]: value }).slice(1, -1), value);
  }
  if (text !== undefined) {
    // The same here. Most events do not have the text anywhere.
    where.push('instr(lower(payload), lower(?)) > 0');
    where.push(`json_search(
      json_remove(lower(payload), '$.eventid', '$.timestamp', '$.platform'), 'one', lower(?), '|'
      ) IS NOT NULL`);
    values.push(toJson(text).slice(1, -1), `%${text.replace(/[%_|]/g, '|$&')}%`);
  }
  return { where: where.join(' AND '), values };
}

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
  tx.rows('SELECT id FROM bugtrail_projects WHERE id IN (?) ORDER BY id FOR UPDATE', [projectIds]);

/** Deletes issues and what belongs to them. Their events must be gone. */
async function deleteIssues(tx: Queries, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const table of ['status_changes', 'issue_facets', 'issue_users']) {
    await tx.run(`DELETE FROM bugtrail_${table} WHERE issue_id IN (?)`, [ids]);
  }
  await tx.run('DELETE FROM bugtrail_counts WHERE scope IN (?)', [ids.map((id) => `issue:${id}`)]);
  await tx.run('DELETE FROM bugtrail_issues WHERE id IN (?)', [ids]);
}

interface PickedEvent {
  projectId: string;
  id: string;
}

/**
 * Deletes events, counts their space as free, and returns how many each issue lost. The projects must
 * be locked.
 */
async function deletePicked(tx: Queries, picked: PickedEvent[]): Promise<Map<string, number>> {
  const lost = new Map<string, number>();
  if (picked.length === 0) return lost;
  const these = `(project_id, id) IN (${tuples(picked.map((e) => [e.projectId, e.id]))})`;
  // Looked at again, because another server may have deleted some before the lock.
  const events = await tx.rows<{ projectId: string; issueId: string; bytes: number }>(
    `SELECT project_id AS projectId, issue_id AS issueId, bytes FROM bugtrail_events WHERE ${these}`,
  );
  await tx.run(`DELETE FROM bugtrail_events WHERE ${these}`);
  const freed = new Map<string, number>();
  for (const { projectId, issueId, bytes } of events) {
    lost.set(issueId, (lost.get(issueId) ?? 0) + 1);
    freed.set(projectId, (freed.get(projectId) ?? 0) + bytes);
  }
  for (const [projectId, bytes] of freed) {
    await tx.run(
      'UPDATE bugtrail_projects SET event_bytes = greatest(0, event_bytes - ?) WHERE id = ?',
      [bytes, projectId],
    );
  }
  return lost;
}

const sumOf = (lost: Map<string, number>) => [...lost.values()].reduce((a, b) => a + b, 0);

/** Stores Bugtrail data in a MySQL database. Run migrate() on the database first. */
export function mysqlStorage(db: MysqlDatabase): StorageAdapter {
  /** Bytes in use. The events count by their own size, because a file does not shrink on a delete. */
  async function size(): Promise<number | null> {
    const row = await db.first<{ bytes: number }>(
      `SELECT CAST((SELECT coalesce(sum(event_bytes), 0) FROM bugtrail_projects)
         + coalesce(sum(data_length + index_length), 0) AS SIGNED) AS bytes
       FROM information_schema.tables
       WHERE table_schema = database() AND table_name LIKE 'bugtrail|_%' ESCAPE '|'
         AND table_name <> 'bugtrail_events'`,
    );
    return row?.bytes ?? null;
  }

  /**
   * Deletes the events that a query picks, which can be of many projects. The projects are locked
   * before any event is touched, as everywhere else: two cleanups would wait for each other otherwise.
   */
  async function pickAndDelete(sql: string, values: unknown[]): Promise<number> {
    const picked = await db.rows<PickedEvent>(sql, values);
    if (picked.length === 0) return 0;
    return db.transaction(async (tx) => {
      await lock(tx, [...new Set(picked.map(({ projectId }) => projectId))]);
      return sumOf(await deletePicked(tx, picked));
    });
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

    getDatabaseSize: size,

    async deleteOldestEvents(limit) {
      const events = await pickAndDelete(
        'SELECT project_id AS projectId, id FROM bugtrail_events ORDER BY received_at LIMIT ?',
        [limit],
      );
      return { events, bytes: await size() };
    },

    async createProject({ id, name, createdAt, database }) {
      await db.run(
        `INSERT INTO bugtrail_projects (id, name, created_at, database_name) VALUES (?, ?, ?, ?)`,
        [id, name, createdAt, database ?? null],
      );
    },

    async createKey(key) {
      await db.run(
        `INSERT INTO bugtrail_project_keys
           (id, type, name, key_hash, public_key, project_ids,
            allowed_origins, allowed_apps, permissions, created_at, expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        `UPDATE bugtrail_project_keys SET project_ids = json_array_append(project_ids, '$', ?)
         WHERE id = ? AND NOT json_contains(project_ids, json_quote(?))`,
        [projectId, keyId, projectId],
      );
    },

    async findKeyByHash(hash) {
      const row = await db.first<KeyRow>(
        `SELECT ${KEY} FROM bugtrail_project_keys WHERE key_hash = ?`,
        [hash],
      );
      return row && toKey(row);
    },

    async listKeys() {
      const rows = await db.rows<KeyRow>(
        `SELECT ${KEY} FROM bugtrail_project_keys ORDER BY created_at, id`,
      );
      return rows.map(toKey);
    },

    async revokeKey(id, revokedAt) {
      const { affectedRows } = await db.run(
        'UPDATE bugtrail_project_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
        [revokedAt, id],
      );
      return affectedRows > 0;
    },

    async recordEvent({ issue, event, person, contentHash, repeatWindowMs, maxEventsPerDay }) {
      const { payload } = event;
      interface Row extends Omit<IssueState, 'status'> {
        result: RecordEventResult;
        isNew: number;
        status: string | null;
      }
      // A procedure answers with a list of results, and the first is the rows of its last SELECT.
      const [rows] = await db.rows<Row[]>(
        'CALL bugtrail_record_event_1(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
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
      const row = rows?.[0];
      if (!row) throw new Error('The database did not say what happened to the event');
      const { result, isNew, status, ...state } = row;
      return { result, isNew: isNew === 1, issue: status === null ? null : { status, ...state } };
    },

    async addDropped(projectId, day, count) {
      await db.run(
        `INSERT INTO bugtrail_usage (project_id, day, dropped) VALUES (?, ?, ?) AS new
         ON DUPLICATE KEY UPDATE dropped = bugtrail_usage.dropped + new.dropped`,
        [projectId, day, count],
      );
    },

    async addSampled(projectId, day, count) {
      await db.run(
        `INSERT INTO bugtrail_usage (project_id, day, sampled) VALUES (?, ?, ?) AS new
         ON DUPLICATE KEY UPDATE sampled = bugtrail_usage.sampled + new.sampled`,
        [projectId, day, count],
      );
    },

    async getUsage(projectId, day) {
      const row = await db.first<Usage>(
        `SELECT \`stored\`, repeated, dropped, sampled FROM bugtrail_usage
         WHERE project_id = ? AND day = ?`,
        [projectId, day],
      );
      return row ?? { stored: 0, repeated: 0, dropped: 0, sampled: 0 };
    },

    async getProjectLimits(projectId) {
      const row = await db.first<LimitsRow>(
        `SELECT ${LIMITS} FROM bugtrail_projects WHERE id = ?`,
        [projectId],
      );
      return row && toLimits(row);
    },

    async setProjectLimits(projectId, own) {
      await db.run(
        `UPDATE bugtrail_projects SET max_events_per_day = ?, event_days = ?, sample_percent = ?,
           store_user_id = ?, store_ip = ?
         WHERE id = ?`,
        [
          own.maxEventsPerDay ?? null,
          own.eventDays ?? null,
          own.samplePercent ?? null,
          own.storeUserId ?? null,
          own.storeIp ?? null,
          projectId,
        ],
      );
    },

    async listProjectLimits() {
      const rows = await db.rows<LimitsRow & { projectId: string }>(
        `SELECT id AS projectId, ${LIMITS} FROM bugtrail_projects
         WHERE coalesce(max_events_per_day, event_days, sample_percent, store_user_id, store_ip)
           IS NOT NULL`,
      );
      return rows.map(({ projectId, ...limits }) => ({ projectId, ...toLimits(limits) }));
    },

    async removeProjectKeys(projectId) {
      await db.transaction(async (tx) => {
        const keys = await tx.rows<{ id: string; projectIds: string }>(
          `SELECT id, project_ids AS projectIds FROM bugtrail_project_keys
           WHERE json_contains(project_ids, json_quote(?)) ORDER BY id FOR UPDATE`,
          [projectId],
        );
        for (const { id, projectIds } of keys) {
          const others = (JSON.parse(projectIds) as string[]).filter(
            (other) => other !== projectId,
          );
          await tx.run('UPDATE bugtrail_project_keys SET project_ids = ? WHERE id = ?', [
            toJson(others),
            id,
          ]);
        }
        // One that sets up projects still has a use without any.
        await tx.run(
          `DELETE FROM bugtrail_project_keys WHERE project_ids = '[]'
             AND NOT json_contains(coalesce(permissions, '[]'), '"setup"')`,
        );
      });
    },

    async deleteProject(projectId, limit) {
      // Keys first, so that nothing new arrives while the rest is deleted.
      await this.removeProjectKeys(projectId);
      const deleted = await pickAndDelete(
        'SELECT project_id AS projectId, id FROM bugtrail_events WHERE project_id = ? LIMIT ?',
        [projectId, limit],
      );
      if (deleted >= limit) return false;

      await db.transaction(async (tx) => {
        await lock(tx, [projectId]);
        const run = (sql: string) => tx.run(sql, [projectId]);
        const issues = 'SELECT id FROM bugtrail_issues WHERE project_id = ?';
        await run('DELETE FROM bugtrail_events WHERE project_id = ?');
        await run(`DELETE FROM bugtrail_status_changes WHERE issue_id IN (${issues})`);
        await run(`DELETE FROM bugtrail_issue_users WHERE issue_id IN (${issues})`);
        await run(`DELETE FROM bugtrail_counts WHERE scope IN
          (SELECT concat('issue:', id) FROM bugtrail_issues WHERE project_id = ?)`);
        // ";" is the character after ":".
        await tx.run('DELETE FROM bugtrail_counts WHERE scope >= ? AND scope < ?', [
          `project:${projectId}:`,
          `project:${projectId};`,
        ]);
        await run(`DELETE FROM bugtrail_source_map_parts WHERE map_id IN
          (SELECT id FROM bugtrail_source_maps WHERE project_id = ?)`);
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
          await run(`DELETE FROM bugtrail_${table} WHERE project_id = ?`);
        }
        await run('DELETE FROM bugtrail_projects WHERE id = ?');
      });
      return true;
    },

    async countEvents(projectId, filter) {
      const { where, values } = matching(projectId, filter);
      const row = await db.first<{ events: number; issues: number }>(
        `SELECT count(*) AS events, count(DISTINCT issue_id) AS issues
         FROM bugtrail_events WHERE ${where}`,
        values,
      );
      return row ?? { events: 0, issues: 0 };
    },

    deleteEvents: (projectId, filter, limit) =>
      db.transaction(async (tx) => {
        await lock(tx, [projectId]);
        const { where, values } = matching(projectId, filter);
        const picked = await tx.rows<PickedEvent>(
          `SELECT project_id AS projectId, id FROM bugtrail_events WHERE ${where} LIMIT ?`,
          [...values, limit],
        );
        const lost = await deletePicked(tx, picked);
        const events = sumOf(lost);
        const done = picked.length < limit;
        if (events === 0) return { events, issues: 0, done };

        const ids = [...lost.keys()];
        // The title of an issue was the message of its first event, which may be gone now.
        await tx.run(
          `UPDATE bugtrail_issues i SET
             event_count = event_count - CASE ${ids.map(() => 'WHEN id = ? THEN ?').join(' ')} END,
             message = coalesce((SELECT json_unquote(json_extract(e.payload, '$.error.message'))
               FROM bugtrail_events e WHERE e.issue_id = i.id
               ORDER BY e.occurred_at DESC LIMIT 1), message)
           WHERE id IN (?)`,
          [...[...lost].flat(), ids],
        );
        const emptied = await tx.rows<{ id: string }>(
          `SELECT i.id FROM bugtrail_issues i WHERE i.id IN (?)
             AND NOT EXISTS (SELECT 1 FROM bugtrail_events e WHERE e.issue_id = i.id)`,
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
        const issues = await tx.rows<{ id: string }>(
          `SELECT i.id FROM bugtrail_issues i
           JOIN bugtrail_issue_users u ON u.issue_id = i.id AND u.person = ?
           WHERE i.project_id = ?`,
          [person, projectId],
        );
        if (issues.length === 0) return;
        const ids = issues.map(({ id }) => id);
        await tx.run('UPDATE bugtrail_issues SET user_count = user_count - 1 WHERE id IN (?)', [
          ids,
        ]);
        await tx.run('DELETE FROM bugtrail_issue_users WHERE person = ? AND issue_id IN (?)', [
          person,
          ids,
        ]);
      });
    },

    async deleteExpired({ now, eventsBefore, issuesBefore, limit }) {
      // Each project has its own age limit, or the one of the install. MySQL uses the index on the
      // time only when it is a fixed one, so the limits are looked up first.
      const projects = await db.rows<{ id: string; days: number | null }>(
        'SELECT id, event_days AS days FROM bugtrail_projects ORDER BY id',
      );
      let events = 0;
      for (let i = 0; i < projects.length && events < limit; i += PROJECTS_AT_ONCE) {
        const some = projects.slice(i, i + PROJECTS_AT_ONCE);
        const old = `(SELECT project_id AS projectId, id FROM bugtrail_events
          WHERE project_id = ? AND received_at < ? LIMIT ?)`;
        events += await pickAndDelete(`${some.map(() => old).join(' UNION ALL ')} LIMIT ?`, [
          ...some.flatMap(({ id, days }) => [
            id,
            days === null ? eventsBefore : now - days * DAY_MS,
            limit - events,
          ]),
          limit - events,
        ]);
      }

      // Going through the projects lets this use the index on (project_id, last_seen).
      const expired = await db.rows<{ id: string; projectId: string }>(
        `SELECT e.id, p.id AS projectId FROM bugtrail_projects p CROSS JOIN LATERAL (
           SELECT i.id FROM bugtrail_issues i WHERE i.project_id = p.id AND i.last_seen < ?
             AND NOT EXISTS (SELECT 1 FROM bugtrail_events o WHERE o.issue_id = i.id)
           ORDER BY i.last_seen, i.id LIMIT ?) e
         LIMIT ?`,
        [issuesBefore, limit, limit],
      );
      let issues = 0;
      if (expired.length > 0) {
        issues = await db.transaction(async (tx) => {
          await lock(tx, [...new Set(expired.map(({ projectId }) => projectId))]);
          // Looked at again, because an event may have come in before the lock.
          const still = await tx.rows<{ id: string }>(
            `SELECT i.id FROM bugtrail_issues i WHERE i.id IN (?) AND i.last_seen < ?
               AND NOT EXISTS (SELECT 1 FROM bugtrail_events e WHERE e.issue_id = i.id)`,
            [expired.map(({ id }) => id), issuesBefore],
          );
          await deleteIssues(
            tx,
            still.map(({ id }) => id),
          );
          return still.length;
        });
      }

      await db.run('DELETE FROM bugtrail_repeats WHERE day < ?', [
        Math.floor(eventsBefore / DAY_MS),
      ]);
      await db.run('DELETE FROM bugtrail_usage WHERE day < ?', [Math.floor(issuesBefore / DAY_MS)]);
      await db.transaction(async (tx) => {
        await tx.run(
          `DELETE p FROM bugtrail_source_map_parts p
           JOIN bugtrail_source_maps m ON m.id = p.map_id WHERE m.used_at < ?`,
          [issuesBefore],
        );
        await tx.run('DELETE FROM bugtrail_source_maps WHERE used_at < ?', [issuesBefore]);
      });
      return { events, issues };
    },

    async listProjects(ids) {
      const filter = ids === 'all' ? '' : 'WHERE id IN (?)';
      const rows = await db.rows<ProjectRow>(
        `SELECT id, name, created_at AS createdAt, database_name AS \`database\`
         FROM bugtrail_projects ${filter} ORDER BY name, id`,
        ids === 'all' ? [] : [ids],
      );
      return rows.map(toProject);
    },

    async listIssues(projectId, query) {
      const { after, limit, sort = 'lastSeen' } = query;
      const column = SORT_COLUMNS[sort];
      const where = ['project_id = ?'];
      const values: unknown[] = [projectId];
      const add = (condition: string, ...more: unknown[]) => {
        where.push(condition);
        values.push(...more);
      };
      if (after) {
        add(`${column} <= ? AND (${column} < ? OR id < ?)`, after.value, after.value, after.id);
      }
      if (query.statuses) add('status IN (?)', query.statuses);
      if (query.platform !== undefined) add('platform = ?', query.platform);
      for (const kind of ['release', 'environment'] as const) {
        if (query[kind] === undefined) continue;
        add(
          `EXISTS (SELECT 1 FROM bugtrail_issue_facets f
             WHERE f.issue_id = i.id AND f.kind = '${kind}' AND f.value = ?)`,
          query[kind],
        );
      }
      if (query.text !== undefined) {
        add(
          "instr(lower(concat(type, ': ', message, ' ', coalesce(culprit, ''))), lower(?)) > 0",
          query.text,
        );
      }
      const rows = await db.rows<Issue>(
        `SELECT ${ISSUE} FROM bugtrail_issues i WHERE ${where.join(' AND ')}
         ORDER BY ${column} DESC, id DESC LIMIT ?`,
        [...values, limit + 1],
      );
      return toPage(rows, limit, (issue) => issue[sort]);
    },

    getIssue: (id) => db.first<Issue>(`SELECT ${ISSUE} FROM bugtrail_issues WHERE id = ?`, [id]),

    async listEvents(issueId, { limit, after }) {
      const older = after ? 'AND occurred_at <= ? AND (occurred_at < ? OR id < ?)' : '';
      const rows = await db.rows<EventRow>(
        `SELECT ${EVENT} FROM bugtrail_events WHERE issue_id = ? ${older}
         ORDER BY occurred_at DESC, id DESC LIMIT ?`,
        [issueId, ...(after ? [after.value, after.value, after.id] : []), limit + 1],
      );
      return toPage(rows.map(toEvent), limit, (event) => event.occurredAt);
    },

    async getEvent(id, projectIds) {
      const filter = projectIds === 'all' ? 'SELECT p.id FROM bugtrail_projects p' : '?';
      const row = await db.first<EventRow>(
        `SELECT ${EVENT} FROM bugtrail_events WHERE id = ? AND project_id IN (${filter}) LIMIT 1`,
        projectIds === 'all' ? [id] : [id, projectIds],
      );
      return row && toEvent(row);
    },
  };
}
