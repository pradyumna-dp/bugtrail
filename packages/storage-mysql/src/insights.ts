import type { Platform, StorageAdapter, Usage } from 'bugtrail-core';
import type { MysqlDatabase } from './database.js';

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

export function insightStorage(db: MysqlDatabase): InsightStorage {
  return {
    getIssueTrends: (issueIds, fromHour, bucketHours) =>
      db.rows(
        `SELECT substr(scope, 7) AS issueId, (hour - ?) DIV ? AS bucket,
           CAST(sum(count) AS SIGNED) AS count
         FROM bugtrail_counts WHERE scope IN (?) AND hour >= ?
         GROUP BY issueId, bucket`,
        [fromHour, bucketHours, issueIds.map((id) => `issue:${id}`), fromHour],
      ),

    getProjectTrend(projectId, fromHour, bucketHours) {
      const prefix = `project:${projectId}:`;
      return db.rows<{ platform: Platform; bucket: number; count: number }>(
        `SELECT substr(scope, ?) AS platform, (hour - ?) DIV ? AS bucket,
           CAST(sum(count) AS SIGNED) AS count
         FROM bugtrail_counts WHERE scope > ? AND scope < ? AND hour >= ?
         GROUP BY platform, bucket`,
        [prefix.length + 1, fromHour, bucketHours, prefix, `${prefix}~`, fromHour],
      );
    },

    async listFacets(projectId) {
      const rows = await db.rows<FacetRow>(
        `SELECT kind, value FROM bugtrail_issue_facets WHERE project_id = ?
         GROUP BY kind, value ORDER BY max(first_seen) DESC, value DESC LIMIT 200`,
        [projectId],
      );
      return toFacets(rows);
    },

    async listIssueFacets(issueId) {
      const rows = await db.rows<FacetRow>(
        `SELECT kind, value FROM bugtrail_issue_facets WHERE issue_id = ?
         ORDER BY first_seen DESC, value DESC LIMIT 200`,
        [issueId],
      );
      return toFacets(rows);
    },

    countByStatus(projectIds) {
      const filter = projectIds === 'all' ? '' : 'WHERE project_id IN (?)';
      return db.rows(
        `SELECT project_id AS projectId, status, count(*) AS count FROM bugtrail_issues
         ${filter} GROUP BY project_id, status`,
        projectIds === 'all' ? [] : [projectIds],
      );
    },

    listUsage: (day) =>
      db.rows<Usage & { projectId: string }>(
        `SELECT u.project_id AS projectId, u.\`stored\`, u.repeated, u.dropped, u.sampled
         FROM bugtrail_usage u JOIN bugtrail_projects p ON p.id = u.project_id WHERE u.day = ?`,
        [day],
      ),

    async addLost(projectId, day, platform, count) {
      await db.run(
        `INSERT INTO bugtrail_lost (project_id, day, platform, count)
         SELECT * FROM (
           SELECT p.id, ? AS day, ? AS platform, ? AS count FROM bugtrail_projects p WHERE p.id = ?
         ) AS new
         ON DUPLICATE KEY UPDATE count = bugtrail_lost.count + new.count`,
        [day, platform, count, projectId],
      );
    },

    listLost: (fromDay) =>
      db.rows<{ projectId: string; platform: Platform; count: number }>(
        `SELECT project_id AS projectId, platform, CAST(sum(count) AS SIGNED) AS count
         FROM bugtrail_lost WHERE day >= ? GROUP BY project_id, platform ORDER BY 3 DESC`,
        [fromDay],
      ),

    async addFailures(hour, count) {
      await db.run(
        `INSERT INTO bugtrail_failures (hour, count) VALUES (?, ?) AS new
         ON DUPLICATE KEY UPDATE count = bugtrail_failures.count + new.count`,
        [hour, count],
      );
    },

    listFailures: (fromHour) =>
      db.rows('SELECT hour, count FROM bugtrail_failures WHERE hour >= ? ORDER BY hour', [
        fromHour,
      ]),

    async deleteOldCounts(beforeHour) {
      await db.run('DELETE FROM bugtrail_counts WHERE hour < ?', [beforeHour]);
      await db.run('DELETE FROM bugtrail_failures WHERE hour < ?', [beforeHour]);
      await db.run('DELETE FROM bugtrail_lost WHERE day < ?', [Math.floor(beforeHour / 24)]);
    },

    async getMeta(key) {
      const row = await db.first<{ value: string }>(
        'SELECT value FROM bugtrail_meta WHERE `key` = ?',
        [key],
      );
      return row?.value ?? null;
    },

    async setMeta(key, value) {
      await db.run(
        `INSERT INTO bugtrail_meta (\`key\`, value) VALUES (?, ?) AS new
         ON DUPLICATE KEY UPDATE value = new.value`,
        [key, value],
      );
    },
  };
}
