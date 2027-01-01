import type { StorageAdapter } from 'bugtrail-core';
import { type PostgresDatabase, toJson } from './database.js';

type SourceMapStorage = Pick<
  StorageAdapter,
  'saveSourceMap' | 'findSourceMapParts' | 'listSourceMaps' | 'deleteSourceMaps'
>;

const DAY_MS = 86_400_000;
/** Keeps one statement at a megabyte or so. */
const PARTS_AT_ONCE = 50;

export function sourceMapStorage(db: PostgresDatabase): SourceMapStorage {
  return {
    async saveSourceMap({ id, projectId, release, file, uploadedAt, parts }) {
      const bytes = parts.reduce((sum, { data }) => sum + data.length, 0);
      await db.transaction(async (tx) => {
        // Keeps the ID of a map that is there. Errors are translated with its old parts until the end.
        const map = await tx.first<{ id: string }>(
          `INSERT INTO bugtrail.source_maps
             (id, project_id, release, file, bytes, uploaded_at, used_at)
           VALUES ($1, $2, $3, $4, $5, $6, $6)
           ON CONFLICT (project_id, release, file) DO UPDATE SET
             bytes = excluded.bytes, uploaded_at = excluded.uploaded_at, used_at = excluded.used_at
           RETURNING id`,
          [id, projectId, release, file, bytes, uploadedAt],
        );
        await tx.run('DELETE FROM bugtrail.source_map_parts WHERE map_id = $1', [map?.id]);
        for (let i = 0; i < parts.length; i += PARTS_AT_ONCE) {
          const some = parts.slice(i, i + PARTS_AT_ONCE);
          await tx.run(
            `INSERT INTO bugtrail.source_map_parts (map_id, line, col, data)
             SELECT $1, * FROM unnest($2::int[], $3::int[], $4::text[])`,
            [
              map?.id,
              some.map(({ line }) => line),
              some.map(({ column }) => column),
              some.map(({ data }) => data),
            ],
          );
        }
      });
    },

    async findSourceMapParts({ projectId, release, positions, at }) {
      const rows = await db.rows<{
        position: number;
        map: string;
        usedAt: number;
        part: string;
        data: string | null;
      }>(
        `SELECT p.number - 1 AS position, m.id AS map, m.used_at AS "usedAt",
           m.id || ':' || s.line || ':' || s.col AS part,
           CASE WHEN row_number() OVER (PARTITION BY m.id, s.line, s.col ORDER BY p.number) = 1
             THEN s.data END AS data
         FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY p (value, number)
         CROSS JOIN LATERAL (
           SELECT f.id, f.used_at FROM bugtrail.source_maps f
           WHERE f.project_id = $2 AND f.release = $3
             AND f.file IN (SELECT jsonb_array_elements_text(p.value -> 'files'))
           ORDER BY length(f.file) DESC LIMIT 1) m
         CROSS JOIN LATERAL (
           SELECT q.line, q.col, q.data FROM bugtrail.source_map_parts q
           WHERE q.map_id = m.id
             AND (q.line, q.col) <= ((p.value ->> 'line')::int, (p.value ->> 'column')::int)
           ORDER BY q.line DESC, q.col DESC LIMIT 1) s
         ORDER BY p.number`,
        [toJson(positions), projectId, release],
      );

      const found: (string | null)[] = positions.map(() => null);
      const parts = new Map<string, string>();
      for (const { part, data } of rows) if (data !== null) parts.set(part, data);
      for (const { position, part } of rows) found[position] = parts.get(part) ?? null;

      // Once a day is enough to keep a map that is still in use.
      const stale = [...new Set(rows.filter((r) => r.usedAt < at - DAY_MS).map((r) => r.map))];
      if (stale.length > 0) {
        await db.run('UPDATE bugtrail.source_maps SET used_at = $1 WHERE id = ANY ($2)', [
          at,
          stale,
        ]);
      }
      return found;
    },

    listSourceMaps: (projectId) =>
      db.rows(
        `SELECT release, count(*) AS files, sum(bytes) AS bytes, max(uploaded_at) AS "uploadedAt"
         FROM bugtrail.source_maps WHERE project_id = $1
         GROUP BY release ORDER BY 4 DESC, release`,
        [projectId],
      ),

    deleteSourceMaps: (projectId, release) =>
      db.run('DELETE FROM bugtrail.source_maps WHERE project_id = $1 AND release = $2', [
        projectId,
        release,
      ]),
  };
}
