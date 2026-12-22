import type { D1Database } from '@cloudflare/workers-types';
import type { CustomStatus, StatusChange, StorageAdapter } from 'bugtrail-core';

type StatusStorage = Pick<
  StorageAdapter,
  | 'changeStatuses'
  | 'listStatusChanges'
  | 'undoStatusChange'
  | 'listStatuses'
  | 'saveStatus'
  | 'deleteStatus'
>;

export function statusStorage(db: D1Database): StatusStorage {
  return {
    async changeStatuses(projectId, changes) {
      if (changes.length === 0) return [];
      const results = await db.batch(
        changes.flatMap(({ id, issueId, to, at, by, note, onlyFrom }) => [
          db
            .prepare(
              `INSERT INTO bugtrail_status_changes
                 (id, issue_id, from_status, to_status, changed_at, changed_by, note)
               SELECT ?1, id, status, ?4, ?5, ?6, ?7 FROM bugtrail_issues
               WHERE id = ?2 AND project_id = ?3 AND status <> ?4 AND (?8 IS NULL OR status = ?8)`,
            )
            .bind(id, issueId, projectId, to, at, by, note, onlyFrom ?? null),
          db
            .prepare(
              `UPDATE bugtrail_issues SET status = ?3,
                 resolved_at = CASE WHEN ?3 = 'resolved' THEN ?4 ELSE resolved_at END,
                 resolved_release = CASE WHEN ?3 = 'resolved' THEN last_release
                   ELSE resolved_release END
               WHERE id = ?2 AND EXISTS (SELECT 1 FROM bugtrail_status_changes WHERE id = ?1)`,
            )
            .bind(id, issueId, to, at),
        ]),
      );
      return changes.filter((_, i) => results[i * 2]?.meta.changes).map((change) => change.id);
    },

    async listStatusChanges(issueId) {
      const { results } = await db
        .prepare(
          `SELECT id, issue_id AS issueId, from_status AS "from", to_status AS "to",
             changed_at AS at, changed_by AS "by", note
           FROM bugtrail_status_changes WHERE issue_id = ? AND undone_at IS NULL
           ORDER BY seq DESC LIMIT 100`,
        )
        .bind(issueId)
        .all<StatusChange>();
      return results;
    },

    async undoStatusChange(issueId, changeId, at) {
      const isLatest = `?2 = (SELECT id FROM bugtrail_status_changes
        WHERE issue_id = ?1 AND undone_at IS NULL ORDER BY seq DESC LIMIT 1)`;
      const [, undone] = await db.batch([
        db
          .prepare(
            `UPDATE bugtrail_issues
             SET status = (SELECT from_status FROM bugtrail_status_changes WHERE id = ?2)
             WHERE id = ?1 AND ${isLatest}`,
          )
          .bind(issueId, changeId),
        db
          .prepare(
            `UPDATE bugtrail_status_changes SET undone_at = ?3
             WHERE issue_id = ?1 AND id = ?2 AND ${isLatest}`,
          )
          .bind(issueId, changeId, at),
      ]);
      return (undone?.meta.changes ?? 0) > 0;
    },

    async listStatuses(projectId) {
      const { results } = await db
        .prepare(
          `SELECT project_id AS projectId, id, label, color, position FROM bugtrail_statuses
           WHERE project_id = ? ORDER BY position, id`,
        )
        .bind(projectId)
        .all<CustomStatus>();
      return results;
    },

    async saveStatus({ projectId, id, label, color, position }) {
      await db
        .prepare(
          `INSERT INTO bugtrail_statuses (project_id, id, label, color, position)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (project_id, id) DO UPDATE SET
             label = excluded.label, color = excluded.color, position = excluded.position`,
        )
        .bind(projectId, id, label, color, position)
        .run();
    },

    async deleteStatus(projectId, id) {
      const { meta } = await db
        .prepare(
          `DELETE FROM bugtrail_statuses WHERE project_id = ?1 AND id = ?2
           AND NOT EXISTS (SELECT 1 FROM bugtrail_issues WHERE project_id = ?1 AND status = ?2)`,
        )
        .bind(projectId, id)
        .run();
      return meta.changes > 0;
    },
  };
}
