import type { Platform, StorageAdapter, Usage } from 'bugtrail-core';
import type { PostgresDatabase } from './database.js';

type InsightStorage = Pick<
  StorageAdapter,
  | 'getIssueTrends'
  | 'getProjectTrend'
  | 'listFacets'
  | 'listIssueFacets'
  | 'countByStatus'
  | 'listUsage'
  | 'addLost'
  | 'listLost'
  | 'addFailures'
  | 'listFailures'
  | 'deleteOldCounts'
  | 'getMeta'
  | 'setMeta'
>;

interface FacetRow {
  kind: string;
  value: string;
}

const toFacets = (rows: FacetRow[]) => ({
  releases: rows.filter((row) => row.kind === 'release').map((row) => row.value),
  environments: rows.filter((row) => row.kind === 'environment').map((row) => row.value),
});

export function insightStorage(db: PostgresDatabase): InsightStorage {
  return {
    getIssueTrends: (issueIds, fromHour, bucketHours) =>
      db.rows(
        `SELECT substr(scope, 7) AS "issueId", (hour - $2::int) / $3::int AS bucket,
           sum(count) AS count
         FROM bugtrail.counts WHERE scope = ANY ($1) AND hour >= $2::int
         GROUP BY 1, 2`,
        [issueIds.map((id) => `issue:${id}`), fromHour, bucketHours],
      ),

    getProjectTrend(projectId, fromHour, bucketHours) {
      const prefix = `project:${projectId}:`;
      return db.rows<{ platform: Platform; bucket: number; count: number }>(
        `SELECT substr(scope, $4::int) AS platform, (hour - $2::int) / $3::int AS bucket,
           sum(count) AS count
         FROM bugtrail.counts WHERE scope > $1 AND scope < $1 || '~' AND hour >= $2::int
         GROUP BY 1, 2`,
        [prefix, fromHour, bucketHours, prefix.length + 1],
      );
    },

    async listFacets(projectId) {
      const rows = await db.rows<FacetRow>(
        `SELECT kind, value FROM bugtrail.issue_facets WHERE project_id = $1
         GROUP BY kind, value ORDER BY max(first_seen) DESC, value DESC LIMIT 200`,
        [projectId],
      );
      return toFacets(rows);
    },

    async listIssueFacets(issueId) {
      const rows = await db.rows<FacetRow>(
        `SELECT kind, value FROM bugtrail.issue_facets WHERE issue_id = $1
         ORDER BY first_seen DESC, value DESC LIMIT 200`,
        [issueId],
      );
      return toFacets(rows);
    },

    countByStatus: (projectIds) =>
      db.rows(
        `SELECT project_id AS "projectId", status, count(*) AS count FROM bugtrail.issues
         WHERE $1::text[] IS NULL OR project_id = ANY ($1) GROUP BY project_id, status`,
        [projectIds === 'all' ? null : projectIds],
      ),

    listUsage: (day) =>
      db.rows<Usage & { projectId: string }>(
        `SELECT u.project_id AS "projectId", u.stored, u.repeated, u.dropped, u.sampled
         FROM bugtrail.usage u JOIN bugtrail.projects p ON p.id = u.project_id WHERE u.day = $1`,
        [day],
      ),

    async addLost(projectId, day, platform, count) {
      await db.run(
        `INSERT INTO bugtrail.lost AS l (project_id, day, platform, count)
         SELECT p.id, $2, $3, $4 FROM bugtrail.projects p WHERE p.id = $1
         ON CONFLICT (project_id, day, platform) DO UPDATE SET count = l.count + excluded.count`,
        [projectId, day, platform, count],
      );
    },

    listLost: (fromDay) =>
      db.rows<{ projectId: string; platform: Platform; count: number }>(
        `SELECT project_id AS "projectId", platform, sum(count) AS count FROM bugtrail.lost
         WHERE day >= $1 GROUP BY 1, 2 ORDER BY 3 DESC`,
        [fromDay],
      ),

    async addFailures(hour, count) {
      await db.run(
        `INSERT INTO bugtrail.failures AS f (hour, count) VALUES ($1, $2)
         ON CONFLICT (hour) DO UPDATE SET count = f.count + excluded.count`,
        [hour, count],
      );
    },

    listFailures: (fromHour) =>
      db.rows('SELECT hour, count FROM bugtrail.failures WHERE hour >= $1 ORDER BY hour', [
        fromHour,
      ]),

    async deleteOldCounts(beforeHour) {
      await db.run('DELETE FROM bugtrail.counts WHERE hour < $1', [beforeHour]);
      await db.run('DELETE FROM bugtrail.failures WHERE hour < $1', [beforeHour]);
      await db.run('DELETE FROM bugtrail.lost WHERE day < $1', [Math.floor(beforeHour / 24)]);
    },

    async getMeta(key) {
      const row = await db.first<{ value: string }>(
        'SELECT value FROM bugtrail.meta WHERE key = $1',
        [key],
      );
      return row?.value ?? null;
    },

    async setMeta(key, value) {
      await db.run(
        `INSERT INTO bugtrail.meta (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [key, value],
      );
    },
  };
}
