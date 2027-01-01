import type { CustomStatus, StatusChange, StorageAdapter } from 'bugtrail-core';
import { type MysqlDatabase, type Queries, tuples } from './database.js';

type StatusStorage = Pick<
  StorageAdapter,
  | 'changeStatuses'
  | 'listStatusChanges'
  | 'undoStatusChange'
  | 'listStatuses'
  | 'saveStatus'
  | 'deleteStatus'
>;

const lock = (tx: Queries, projectId: string) =>
  tx.rows('SELECT id FROM bugtrail_projects WHERE id = ? FOR UPDATE', [projectId]);

export function statusStorage(db: MysqlDatabase): StatusStorage {
  return {
    async changeStatuses(projectId, changes) {
      if (changes.length === 0) return [];
      return db.transaction(async (tx) => {
        await lock(tx, projectId);
        const issues = await tx.rows<{ id: string; status: string }>(
          'SELECT id, status FROM bugtrail_issues WHERE project_id = ? AND id IN (?)',
          [projectId, changes.map(({ issueId }) => issueId)],
        );
        const current = new Map(issues.map(({ id, status }) => [id, status]));
        // In the order given, because two of them can be about the same issue.
        const made = changes.flatMap((change) => {
          const from = current.get(change.issueId);
          if (from === undefined || from === change.to) return [];
          if (change.onlyFrom !== undefined && change.onlyFrom !== from) return [];
          current.set(change.issueId, change.to);
          return [{ ...change, from }];
        });
        if (made.length === 0) return [];
        await tx.run(
          `INSERT INTO bugtrail_status_changes
             (id, issue_id, from_status, to_status, changed_at, changed_by, note)
           VALUES ${tuples(made.map((c) => [c.id, c.issueId, c.from, c.to, c.at, c.by, c.note]))}`,
        );
        const last = new Map(made.map((change) => [change.issueId, change]));
        const resolved = new Map(
          made.filter(({ to }) => to === 'resolved').map((change) => [change.issueId, change]),
        );
        if (resolved.size > 0) {
          const times = [...resolved.values()].map(({ issueId, at }) => [issueId, at]);
          await tx.run(
            `UPDATE bugtrail_issues SET resolved_release = last_release, resolved_at = CASE
               ${times.map(() => 'WHEN id = ? THEN ?').join(' ')} END
             WHERE id IN (?)`,
            [...times.flat(), [...resolved.keys()]],
          );
        }
        await tx.run(
          `UPDATE bugtrail_issues SET status = CASE
             ${[...last].map(() => 'WHEN id = ? THEN ?').join(' ')} END
           WHERE id IN (?)`,
          [...[...last.values()].flatMap(({ issueId, to }) => [issueId, to]), [...last.keys()]],
        );
        return made.map(({ id }) => id);
      });
    },

    listStatusChanges: (issueId) =>
      db.rows<StatusChange>(
        `SELECT id, issue_id AS issueId, from_status AS \`from\`, to_status AS \`to\`,
           changed_at AS at, changed_by AS \`by\`, note
         FROM bugtrail_status_changes WHERE issue_id = ? AND undone_at IS NULL
         ORDER BY seq DESC LIMIT 100`,
        [issueId],
      ),

    undoStatusChange: (issueId, changeId, at) =>
      db.transaction(async (tx) => {
        const issue = await tx.first<{ projectId: string }>(
          'SELECT project_id AS projectId FROM bugtrail_issues WHERE id = ?',
          [issueId],
        );
        if (!issue) return false;
        // The same lock that changing a status takes.
        await lock(tx, issue.projectId);
        const latest = await tx.first<{ id: string; from: string }>(
          `SELECT id, from_status AS \`from\` FROM bugtrail_status_changes
           WHERE issue_id = ? AND undone_at IS NULL ORDER BY seq DESC LIMIT 1`,
          [issueId],
        );
        if (latest?.id !== changeId) return false;
        await tx.run('UPDATE bugtrail_status_changes SET undone_at = ? WHERE id = ?', [
          at,
          changeId,
        ]);
        await tx.run('UPDATE bugtrail_issues SET status = ? WHERE id = ?', [latest.from, issueId]);
        return true;
      }),

    listStatuses: (projectId) =>
      db.rows<CustomStatus>(
        `SELECT project_id AS projectId, id, label, color, position FROM bugtrail_statuses
         WHERE project_id = ? ORDER BY position, id`,
        [projectId],
      ),

    async saveStatus({ projectId, id, label, color, position }) {
      await db.run(
        `INSERT INTO bugtrail_statuses (project_id, id, label, color, position)
         VALUES (?, ?, ?, ?, ?) AS new
         ON DUPLICATE KEY UPDATE
           label = new.label, color = new.color, position = new.position`,
        [projectId, id, label, color, position],
      );
    },

    deleteStatus: (projectId, id) =>
      db.transaction(async (tx) => {
        // Nobody can give an issue this status in between.
        await lock(tx, projectId);
        const { affectedRows } = await tx.run(
          `DELETE FROM bugtrail_statuses WHERE project_id = ? AND id = ? AND NOT EXISTS
             (SELECT 1 FROM bugtrail_issues WHERE project_id = ? AND status = ?)`,
          [projectId, id, projectId, id],
        );
        return affectedRows > 0;
      }),
  };
}
