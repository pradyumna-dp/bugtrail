import type { CustomStatus, NewStatusChange, StatusChange, StorageAdapter } from 'bugtrail-core';
import { type PostgresDatabase, toJson } from './database.js';

type StatusStorage = Pick<
  StorageAdapter,
  | 'changeStatuses'
  | 'listStatusChanges'
  | 'undoStatusChange'
  | 'listStatuses'
  | 'saveStatus'
  | 'deleteStatus'
>;

/** Splits changes so that no group has two of one issue, which have to see each other. */
function inTurns(changes: readonly NewStatusChange[]): NewStatusChange[][] {
  const groups: NewStatusChange[][] = [];
  const seen = new Map<string, number>();
  for (const change of changes) {
    const turn = seen.get(change.issueId) ?? 0;
    seen.set(change.issueId, turn + 1);
    groups[turn] ??= [];
    groups[turn].push(change);
  }
  return groups;
}

export function statusStorage(db: PostgresDatabase): StatusStorage {
  return {
    async changeStatuses(projectId, changes) {
      if (changes.length === 0) return [];
      const made = await db.transaction(async (tx) => {
        await tx.run('SELECT FROM bugtrail.projects WHERE id = $1 FOR NO KEY UPDATE', [projectId]);
        const ids: string[] = [];
        for (const group of inTurns(changes)) {
          const rows = await tx.rows<{ id: string }>(
            `WITH wanted AS (
               SELECT * FROM jsonb_to_recordset($2::jsonb) w
                 (id text, "issueId" text, "to" text, at bigint, by text, note text, "onlyFrom" text)),
             changed AS (
               INSERT INTO bugtrail.status_changes
                 (id, issue_id, from_status, to_status, changed_at, changed_by, note)
               SELECT w.id, i.id, i.status, w."to", w.at, w.by, w.note
               FROM wanted w JOIN bugtrail.issues i ON i.id = w."issueId" AND i.project_id = $1
               WHERE i.status <> w."to" AND (w."onlyFrom" IS NULL OR i.status = w."onlyFrom")
               RETURNING id, issue_id, to_status, changed_at),
             updated AS (
               UPDATE bugtrail.issues i SET status = c.to_status,
                 resolved_at = CASE WHEN c.to_status = 'resolved' THEN c.changed_at
                   ELSE i.resolved_at END,
                 resolved_release = CASE WHEN c.to_status = 'resolved' THEN i.last_release
                   ELSE i.resolved_release END
               FROM changed c WHERE i.id = c.issue_id)
             SELECT id FROM changed`,
            [projectId, toJson(group)],
          );
          ids.push(...rows.map(({ id }) => id));
        }
        return new Set(ids);
      });
      return changes.filter(({ id }) => made.has(id)).map(({ id }) => id);
    },

    listStatusChanges: (issueId) =>
      db.rows<StatusChange>(
        `SELECT id, issue_id AS "issueId", from_status AS "from", to_status AS "to",
           changed_at AS at, changed_by AS "by", note
         FROM bugtrail.status_changes WHERE issue_id = $1 AND undone_at IS NULL
         ORDER BY seq DESC LIMIT 100`,
        [issueId],
      ),

    undoStatusChange: (issueId, changeId, at) =>
      db.transaction(async (tx) => {
        // The same lock that changing a status takes.
        await tx.run(
          `SELECT FROM bugtrail.projects
           WHERE id = (SELECT project_id FROM bugtrail.issues WHERE id = $1) FOR NO KEY UPDATE`,
          [issueId],
        );
        const undone = await tx.first<{ from_status: string }>(
          `UPDATE bugtrail.status_changes SET undone_at = $3
           WHERE id = $2 AND seq = (SELECT max(seq) FROM bugtrail.status_changes
             WHERE issue_id = $1 AND undone_at IS NULL)
           RETURNING from_status`,
          [issueId, changeId, at],
        );
        if (!undone) return false;
        await tx.run('UPDATE bugtrail.issues SET status = $2 WHERE id = $1', [
          issueId,
          undone.from_status,
        ]);
        return true;
      }),

    listStatuses: (projectId) =>
      db.rows<CustomStatus>(
        `SELECT project_id AS "projectId", id, label, color, position FROM bugtrail.statuses
         WHERE project_id = $1 ORDER BY position, id`,
        [projectId],
      ),

    async saveStatus({ projectId, id, label, color, position }) {
      await db.run(
        `INSERT INTO bugtrail.statuses (project_id, id, label, color, position)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (project_id, id) DO UPDATE SET
           label = excluded.label, color = excluded.color, position = excluded.position`,
        [projectId, id, label, color, position],
      );
    },

    deleteStatus: (projectId, id) =>
      db.transaction(async (tx) => {
        // Nobody can give an issue this status in between.
        await tx.run('SELECT FROM bugtrail.projects WHERE id = $1 FOR NO KEY UPDATE', [projectId]);
        const deleted = await tx.run(
          `DELETE FROM bugtrail.statuses WHERE project_id = $1 AND id = $2 AND NOT EXISTS
             (SELECT FROM bugtrail.issues WHERE project_id = $1 AND status = $2)`,
          [projectId, id],
        );
        return deleted > 0;
      }),
  };
}
