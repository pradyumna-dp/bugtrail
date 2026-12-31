import type { D1Database } from '@cloudflare/workers-types';
import type { AlertChannel, StorageAdapter } from 'bugtrail-core';

type AlertStorage = Pick<
  StorageAdapter,
  | 'createAlertChannel'
  | 'listAlertChannels'
  | 'deleteAlertChannel'
  | 'noteAlertResult'
  | 'countAlert'
  | 'takeHeldAlerts'
>;

type Row = Omit<AlertChannel, 'includeMessage'> & { includeMessage: number };

export function alertStorage(db: D1Database): AlertStorage {
  return {
    async createAlertChannel(channel) {
      await db
        .prepare(
          `INSERT INTO bugtrail_alert_channels
             (id, project_id, kind, name, hint, sealed, include_message, service_url, created_at,
              last_at, last_error)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          channel.id,
          channel.projectId,
          channel.kind,
          channel.name,
          channel.hint,
          channel.sealed,
          Number(channel.includeMessage),
          channel.serviceUrl,
          channel.createdAt,
          channel.lastAt,
          channel.lastError,
        )
        .run();
    },

    async listAlertChannels(projectId) {
      const { results } = await db
        .prepare(
          `SELECT id, project_id AS projectId, kind, name, hint, sealed,
             include_message AS includeMessage, service_url AS serviceUrl,
             created_at AS createdAt, last_at AS lastAt, last_error AS lastError
           FROM bugtrail_alert_channels WHERE ?1 IS NULL OR project_id = ?1
           ORDER BY created_at, id`,
        )
        .bind(projectId === 'all' ? null : projectId)
        .all<Row>();
      return results.map((row) => ({ ...row, includeMessage: row.includeMessage === 1 }));
    },

    async deleteAlertChannel(projectId, id) {
      const { meta } = await db
        .prepare('DELETE FROM bugtrail_alert_channels WHERE project_id = ? AND id = ?')
        .bind(projectId, id)
        .run();
      return meta.changes > 0;
    },

    async noteAlertResult(id, at, error) {
      await db
        .prepare('UPDATE bugtrail_alert_channels SET last_at = ?, last_error = ? WHERE id = ?')
        .bind(at, error, id)
        .run();
    },

    async countAlert(projectId, hour) {
      const row = await db
        .prepare(
          `INSERT INTO bugtrail_alert_counts (project_id, hour, count) VALUES (?, ?, 1)
           ON CONFLICT (project_id, hour) DO UPDATE SET count = count + 1 RETURNING count`,
        )
        .bind(projectId, hour)
        .first<{ count: number }>();
      return row?.count ?? 1;
    },

    async takeHeldAlerts(beforeHour, limit) {
      const { results } = await db
        .prepare(
          `DELETE FROM bugtrail_alert_counts WHERE hour < ?
           RETURNING project_id AS projectId, count`,
        )
        .bind(beforeHour)
        .all<{ projectId: string; count: number }>();
      const held = new Map<string, number>();
      for (const { projectId, count } of results) {
        if (count > limit) held.set(projectId, (held.get(projectId) ?? 0) + count - limit);
      }
      return [...held].map(([projectId, count]) => ({ projectId, count }));
    },
  };
}
