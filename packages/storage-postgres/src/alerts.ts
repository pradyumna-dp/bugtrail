import type { AlertChannel, StorageAdapter } from 'bugtrail-core';
import type { PostgresDatabase } from './database.js';

type AlertStorage = Pick<
  StorageAdapter,
  | 'createAlertChannel'
  | 'listAlertChannels'
  | 'deleteAlertChannel'
  | 'noteAlertResult'
  | 'countAlert'
  | 'takeHeldAlerts'
>;

export function alertStorage(db: PostgresDatabase): AlertStorage {
  return {
    async createAlertChannel(channel) {
      await db.run(
        `INSERT INTO bugtrail.alert_channels
           (id, project_id, kind, name, hint, sealed, include_message, service_url, created_at,
            last_at, last_error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          channel.id,
          channel.projectId,
          channel.kind,
          channel.name,
          channel.hint,
          channel.sealed,
          channel.includeMessage,
          channel.serviceUrl,
          channel.createdAt,
          channel.lastAt,
          channel.lastError,
        ],
      );
    },

    listAlertChannels: (projectId) =>
      db.rows<AlertChannel>(
        `SELECT id, project_id AS "projectId", kind, name, hint, sealed,
           include_message AS "includeMessage", service_url AS "serviceUrl",
           created_at AS "createdAt", last_at AS "lastAt", last_error AS "lastError"
         FROM bugtrail.alert_channels WHERE $1::text IS NULL OR project_id = $1
         ORDER BY created_at, id`,
        [projectId === 'all' ? null : projectId],
      ),

    async deleteAlertChannel(projectId, id) {
      const deleted = await db.run(
        'DELETE FROM bugtrail.alert_channels WHERE project_id = $1 AND id = $2',
        [projectId, id],
      );
      return deleted > 0;
    },

    async noteAlertResult(id, at, error) {
      await db.run(
        'UPDATE bugtrail.alert_channels SET last_at = $1, last_error = $2 WHERE id = $3',
        [at, error, id],
      );
    },

    async countAlert(projectId, hour) {
      const row = await db.first<{ count: number }>(
        `INSERT INTO bugtrail.alert_counts AS c (project_id, hour, count) VALUES ($1, $2, 1)
         ON CONFLICT (project_id, hour) DO UPDATE SET count = c.count + 1 RETURNING count`,
        [projectId, hour],
      );
      return row?.count ?? 1;
    },

    takeHeldAlerts: (beforeHour, limit) =>
      db.rows<{ projectId: string; count: number }>(
        `WITH gone AS (
           DELETE FROM bugtrail.alert_counts WHERE hour < $1 RETURNING project_id, count)
         SELECT project_id AS "projectId", sum(count - $2) AS count FROM gone
         WHERE count > $2 GROUP BY project_id`,
        [beforeHour, limit],
      ),
  };
}
