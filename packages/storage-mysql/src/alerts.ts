import type { AlertChannel, StorageAdapter } from 'bugtrail-core';
import { type MysqlDatabase, tuples } from './database.js';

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

export function alertStorage(db: MysqlDatabase): AlertStorage {
  return {
    async createAlertChannel(channel) {
      await db.run(
        `INSERT INTO bugtrail_alert_channels
           (id, project_id, kind, name, hint, sealed, include_message, service_url, created_at,
            last_at, last_error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

    async listAlertChannels(projectId) {
      const filter = projectId === 'all' ? '' : 'WHERE project_id = ?';
      const rows = await db.rows<Row>(
        `SELECT id, project_id AS projectId, kind, name, hint, sealed,
           include_message AS includeMessage, service_url AS serviceUrl,
           created_at AS createdAt, last_at AS lastAt, last_error AS lastError
         FROM bugtrail_alert_channels ${filter} ORDER BY created_at, id`,
        projectId === 'all' ? [] : [projectId],
      );
      return rows.map((row) => ({ ...row, includeMessage: row.includeMessage === 1 }));
    },

    async deleteAlertChannel(projectId, id) {
      const { affectedRows } = await db.run(
        'DELETE FROM bugtrail_alert_channels WHERE project_id = ? AND id = ?',
        [projectId, id],
      );
      return affectedRows > 0;
    },

    async noteAlertResult(id, at, error) {
      await db.run('UPDATE bugtrail_alert_channels SET last_at = ?, last_error = ? WHERE id = ?', [
        at,
        error,
        id,
      ]);
    },

    async countAlert(projectId, hour) {
      // Hands back the number it sets, where the ID of a new row would be.
      const { affectedRows, insertId } = await db.run(
        `INSERT INTO bugtrail_alert_counts (project_id, hour, count) VALUES (?, ?, 1)
         ON DUPLICATE KEY UPDATE count = last_insert_id(count + 1)`,
        [projectId, hour],
      );
      return affectedRows === 1 ? 1 : insertId;
    },

    takeHeldAlerts: (beforeHour, limit) =>
      db.transaction(async (tx) => {
        const rows = await tx.rows<{ projectId: string; hour: number; count: number }>(
          `SELECT project_id AS projectId, hour, count FROM bugtrail_alert_counts
           WHERE hour < ? ORDER BY project_id, hour FOR UPDATE`,
          [beforeHour],
        );
        if (rows.length === 0) return [];
        await tx.run(
          `DELETE FROM bugtrail_alert_counts WHERE (project_id, hour) IN
             (${tuples(rows.map(({ projectId, hour }) => [projectId, hour]))})`,
        );
        const held = new Map<string, number>();
        for (const { projectId, count } of rows) {
          if (count > limit) held.set(projectId, (held.get(projectId) ?? 0) + count - limit);
        }
        return [...held].map(([projectId, count]) => ({ projectId, count }));
      }),
  };
}
