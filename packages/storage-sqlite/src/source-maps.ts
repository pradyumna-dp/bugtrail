import type { StorageAdapter } from 'bugtrail-core';
import type { SqliteDatabase } from './database.js';

type SourceMapStorage = Pick<
  StorageAdapter,
  'saveSourceMap' | 'findSourceMapParts' | 'listSourceMaps' | 'deleteSourceMaps'
>;

const DAY_MS = 86_400_000;
/** Keeps each batch well below what one request may hold on D1 and Turso. */
const PARTS_AT_ONCE = 25;

export function sourceMapStorage(db: SqliteDatabase): SourceMapStorage {
  return {
    async saveSourceMap({ id, projectId, release, file, uploadedAt, parts }) {
      const same = 'project_id = ? AND release = ? AND file = ?';
      const insert = (some: typeof parts) =>
        some.map(({ line, column, data }) =>
          db
            .prepare(
              'INSERT INTO bugtrail_source_map_parts (map_id, line, col, data) VALUES (?, ?, ?, ?)',
            )
            .bind(id, line, column, data),
        );
      const bytes = parts.reduce((sum, { data }) => sum + data.length, 0);
      // Under a name nobody looks for until all parts are there. If the upload stops halfway, this
      // row lets the parts expire.
      await db
        .prepare(
          `INSERT INTO bugtrail_source_maps
             (id, project_id, release, file, bytes, uploaded_at, used_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, projectId, release, `unfinished:${id}`, bytes, uploadedAt, uploadedAt)
        .run();
      for (let i = 0; i < parts.length; i += PARTS_AT_ONCE) {
        await db.batch(insert(parts.slice(i, i + PARTS_AT_ONCE)));
      }
      await db.batch([
        db
          .prepare(
            `DELETE FROM bugtrail_source_map_parts
             WHERE map_id IN (SELECT id FROM bugtrail_source_maps WHERE ${same})`,
          )
          .bind(projectId, release, file),
        db.prepare(`DELETE FROM bugtrail_source_maps WHERE ${same}`).bind(projectId, release, file),
        db.prepare('UPDATE bugtrail_source_maps SET file = ? WHERE id = ?').bind(file, id),
      ]);
    },

    async findSourceMapParts({ projectId, release, positions, at }) {
      const { results } = await db
        .prepare(
          `SELECT p.key AS position, m.id AS map, m.used_at AS usedAt, s.id AS part,
             CASE WHEN row_number() OVER (PARTITION BY s.id ORDER BY p.key) = 1
               THEN s.data END AS data
           FROM json_each(?1) p
           JOIN bugtrail_source_maps m ON m.id = (
             SELECT f.id FROM json_each(p.value, '$.files') c
             JOIN bugtrail_source_maps f
               ON f.project_id = ?2 AND f.release = ?3 AND f.file = c.value
             ORDER BY length(c.value) DESC LIMIT 1)
           JOIN bugtrail_source_map_parts s ON s.id = (
             SELECT q.id FROM bugtrail_source_map_parts q
             WHERE q.map_id = m.id AND (q.line, q.col) <= (p.value ->> 'line', p.value ->> 'column')
             ORDER BY q.line DESC, q.col DESC LIMIT 1)
           ORDER BY p.key`,
        )
        .bind(JSON.stringify(positions), projectId, release)
        .all<{
          position: number;
          map: string;
          usedAt: number;
          part: number;
          data: string | null;
        }>();

      const found: (string | null)[] = positions.map(() => null);
      const parts = new Map<number, string>();
      for (const { part, data } of results) if (data !== null) parts.set(part, data);
      for (const { position, part } of results) found[position] = parts.get(part) ?? null;

      // Once a day is enough to keep a map that is still in use.
      const stale = new Set(results.filter((r) => r.usedAt < at - DAY_MS).map((r) => r.map));
      if (stale.size > 0) {
        await db
          .prepare(
            'UPDATE bugtrail_source_maps SET used_at = ? WHERE id IN (SELECT value FROM json_each(?))',
          )
          .bind(at, JSON.stringify([...stale]))
          .run();
      }
      return found;
    },

    async listSourceMaps(projectId) {
      const { results } = await db
        .prepare(
          `SELECT release, count(*) AS files, sum(bytes) AS bytes, max(uploaded_at) AS uploadedAt
           FROM bugtrail_source_maps
           WHERE project_id = ? AND file NOT LIKE 'unfinished:%'
           GROUP BY release ORDER BY uploadedAt DESC, release`,
        )
        .bind(projectId)
        .all<{ release: string; files: number; bytes: number; uploadedAt: number }>();
      return results;
    },

    async deleteSourceMaps(projectId, release) {
      const [, maps] = await db.batch([
        db
          .prepare(
            `DELETE FROM bugtrail_source_map_parts WHERE map_id IN
               (SELECT id FROM bugtrail_source_maps WHERE project_id = ? AND release = ?)`,
          )
          .bind(projectId, release),
        db
          .prepare('DELETE FROM bugtrail_source_maps WHERE project_id = ? AND release = ?')
          .bind(projectId, release),
      ]);
      return maps?.meta.changes ?? 0;
    },
  };
}
