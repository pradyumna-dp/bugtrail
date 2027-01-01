import type { D1Database } from '@cloudflare/workers-types';
import type { Platform, StorageAdapter, Usage } from 'bugtrail-core';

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

export function insightStorage(db: D1Database): InsightStorage {
  return {
    async getIssueTrends(issueIds, fromHour, bucketHours) {
      const { results } = await db
        .prepare(
          `SELECT substr(scope, 7) AS issueId, CAST((hour - ?2) / ?3 AS INTEGER) AS bucket, sum(count) AS count
           FROM bugtrail_counts
           WHERE scope IN (SELECT 'issue:' || value FROM json_each(?1)) AND hour >= ?2
           GROUP BY 1, 2`,
        )
        .bind(JSON.stringify(issueIds), fromHour, bucketHours)
        .all<{ issueId: string; bucket: number; count: number }>();
      return results;
    },

    async getProjectTrend(projectId, fromHour, bucketHours) {
      const prefix = `project:${projectId}:`;
      const { results } = await db
        .prepare(
          `SELECT substr(scope, ?4) AS platform, CAST((hour - ?2) / ?3 AS INTEGER) AS bucket, sum(count) AS count
           FROM bugtrail_counts
           WHERE scope > ?1 AND scope < ?1 || '~' AND hour >= ?2
           GROUP BY 1, 2`,
        )
        .bind(prefix, fromHour, bucketHours, prefix.length + 1)
        .all<{ platform: Platform; bucket: number; count: number }>();
      return results;
    },

    async listFacets(projectId) {
      const { results } = await db
        .prepare(
          `SELECT kind, value FROM (
             SELECT kind, value, max(first_seen) AS latest FROM bugtrail_issue_facets
             WHERE project_id = ? GROUP BY kind, value)
           ORDER BY latest DESC, value DESC LIMIT 200`,
        )
        .bind(projectId)
        .all<FacetRow>();
      return toFacets(results);
    },

    async listIssueFacets(issueId) {
      const { results } = await db
        .prepare(
          `SELECT kind, value FROM bugtrail_issue_facets WHERE issue_id = ?
           ORDER BY first_seen DESC, value DESC LIMIT 200`,
        )
        .bind(issueId)
        .all<FacetRow>();
      return toFacets(results);
    },

    async countByStatus(projectIds) {
      const { results } = await db
        .prepare(
          `SELECT project_id AS projectId, status, count(*) AS count FROM bugtrail_issues
           WHERE ?1 IS NULL OR project_id IN (SELECT value FROM json_each(?1))
           GROUP BY project_id, status`,
        )
        .bind(projectIds === 'all' ? null : JSON.stringify(projectIds))
        .all<{ projectId: string; status: string; count: number }>();
      return results;
    },

    async listUsage(day) {
      const { results } = await db
        .prepare(
          `SELECT project_id AS projectId, stored, repeated, dropped, sampled FROM bugtrail_usage
           WHERE day = ? AND project_id IN (SELECT id FROM bugtrail_projects)`,
        )
        .bind(day)
        .all<Usage & { projectId: string }>();
      return results;
    },

    async addLost(projectId, day, platform, count) {
      await db
        .prepare(
          `INSERT INTO bugtrail_lost (project_id, day, platform, count)
           SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM bugtrail_projects WHERE id = ?1)
           ON CONFLICT (project_id, day, platform) DO UPDATE SET count = count + excluded.count`,
        )
        .bind(projectId, day, platform, count)
        .run();
    },

    async listLost(fromDay) {
      const { results } = await db
        .prepare(
          `SELECT project_id AS projectId, platform, sum(count) AS count FROM bugtrail_lost
           WHERE day >= ? GROUP BY 1, 2 ORDER BY 3 DESC`,
        )
        .bind(fromDay)
        .all<{ projectId: string; platform: Platform; count: number }>();
      return results;
    },

    async addFailures(hour, count) {
      await db
        .prepare(
          `INSERT INTO bugtrail_failures (hour, count) VALUES (?, ?)
           ON CONFLICT (hour) DO UPDATE SET count = count + excluded.count`,
        )
        .bind(hour, count)
        .run();
    },

    async listFailures(fromHour) {
      const { results } = await db
        .prepare('SELECT hour, count FROM bugtrail_failures WHERE hour >= ? ORDER BY hour')
        .bind(fromHour)
        .all<{ hour: number; count: number }>();
      return results;
    },

    async deleteOldCounts(beforeHour) {
      await db.batch([
        ...['bugtrail_counts', 'bugtrail_failures'].map((table) =>
          db.prepare(`DELETE FROM ${table} WHERE hour < ?`).bind(beforeHour),
        ),
        db.prepare('DELETE FROM bugtrail_lost WHERE day < ?').bind(Math.floor(beforeHour / 24)),
      ]);
    },

    async getMeta(key) {
      const row = await db
        .prepare('SELECT value FROM bugtrail_meta WHERE key = ?')
        .bind(key)
        .first<{ value: string }>();
      return row?.value ?? null;
    },

    async setMeta(key, value) {
      await db
        .prepare(
          `INSERT INTO bugtrail_meta (key, value) VALUES (?, ?)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        )
        .bind(key, value)
        .run();
    },
  };
}
