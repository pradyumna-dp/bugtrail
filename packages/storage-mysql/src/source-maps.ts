import type { StorageAdapter } from 'bugtrail-core';
import { type MysqlDatabase, tuples } from './database.js';

type SourceMapStorage = Pick<
  StorageAdapter,
  'saveSourceMap' | 'findSourceMapParts' | 'listSourceMaps' | 'deleteSourceMaps'
>;

const DAY_MS = 86_400_000;
/** Keeps one statement at a megabyte or so. */
const PARTS_AT_ONCE = 50;
const HASH = 'unhex(sha2(?, 256))';

export function sourceMapStorage(db: MysqlDatabase): SourceMapStorage {
  return {
    async saveSourceMap({ id, projectId, release, file, uploadedAt, parts }) {
      const bytes = parts.reduce((sum, { data }) => sum + data.length, 0);
      await db.transaction(async (tx) => {
        // Keeps the ID of a map that is there. Errors are translated with its old parts until the end.
        await tx.run(
          `INSERT INTO bugtrail_source_maps
             (id, project_id, \`release\`, file, file_hash, bytes, uploaded_at, used_at)
           VALUES (?, ?, ?, ?, ${HASH}, ?, ?, ?) AS new
           ON DUPLICATE KEY UPDATE
             bytes = new.bytes, uploaded_at = new.uploaded_at, used_at = new.used_at`,
          [id, projectId, release, file, file, bytes, uploadedAt, uploadedAt],
        );
        const map = await tx.first<{ id: string }>(
          `SELECT id FROM bugtrail_source_maps
           WHERE project_id = ? AND \`release\` = ? AND file_hash = ${HASH}`,
          [projectId, release, file],
        );
        const mapId = map?.id ?? id;
        await tx.run('DELETE FROM bugtrail_source_map_parts WHERE map_id = ?', [mapId]);
        for (let i = 0; i < parts.length; i += PARTS_AT_ONCE) {
          const some = parts.slice(i, i + PARTS_AT_ONCE);
          await tx.run(
            `INSERT INTO bugtrail_source_map_parts (map_id, line, col, data) VALUES
               ${tuples(some.map(({ line, column, data }) => [mapId, line, column, data]))}`,
          );
        }
      });
    },

    findSourceMapParts: ({ projectId, release, positions, at }) =>
      db.session(async (session) => {
        const found: (string | null)[] = positions.map(() => null);
        const files = [...new Set(positions.flatMap((position) => position.files))];
        if (files.length === 0) return found;
        const maps = await session.rows<{ id: string; file: string; usedAt: number }>(
          `SELECT id, file, used_at AS usedAt FROM bugtrail_source_maps
           WHERE project_id = ? AND \`release\` = ?
             AND file_hash IN (${files.map(() => HASH).join(', ')})`,
          [projectId, release, ...files],
        );
        maps.sort((a, b) => b.file.length - a.file.length);
        const wanted = positions.flatMap(({ files, line, column }, position) => {
          const map = maps.find(({ file }) => files.includes(file));
          return map ? [{ position, map, line, column }] : [];
        });
        if (wanted.length === 0) return found;

        // First which part covers each position, then each of those once: many share one.
        const places = await session.rows<{ position: number; line: number; col: number }>(
          wanted
            .map(
              () => `(SELECT ? AS position, line, col FROM bugtrail_source_map_parts
                WHERE map_id = ? AND line <= ? AND (line < ? OR col <= ?)
                ORDER BY line DESC, col DESC LIMIT 1)`,
            )
            .join(' UNION ALL '),
          wanted.flatMap(({ position, map, line, column }) => [
            position,
            map.id,
            line,
            line,
            column,
          ]),
        );
        const mapOf = new Map(wanted.map(({ position, map }) => [position, map]));
        const keyOf = (id: string, line: number, col: number) => `${id}:${line}:${col}`;
        const keys = new Map(
          places.map(({ position, line, col }) => {
            const id = mapOf.get(position)?.id ?? '';
            return [keyOf(id, line, col), [id, line, col]];
          }),
        );
        if (keys.size === 0) return found;
        const parts = await session.rows<{ id: string; line: number; col: number; data: string }>(
          `SELECT map_id AS id, line, col, data FROM bugtrail_source_map_parts
           WHERE (map_id, line, col) IN (${tuples([...keys.values()])})`,
        );
        const dataOf = new Map(
          parts.map((part) => [keyOf(part.id, part.line, part.col), part.data]),
        );
        for (const { position, line, col } of places) {
          found[position] = dataOf.get(keyOf(mapOf.get(position)?.id ?? '', line, col)) ?? null;
        }

        // Once a day is enough to keep a map that is still in use.
        const used = new Set(wanted.map(({ map }) => map));
        const stale = [...used].filter(({ usedAt }) => usedAt < at - DAY_MS).map(({ id }) => id);
        if (stale.length > 0) {
          await session.run('UPDATE bugtrail_source_maps SET used_at = ? WHERE id IN (?)', [
            at,
            stale,
          ]);
        }
        return found;
      }),

    listSourceMaps: (projectId) =>
      db.rows(
        `SELECT \`release\`, count(*) AS files, CAST(sum(bytes) AS SIGNED) AS bytes,
           max(uploaded_at) AS uploadedAt
         FROM bugtrail_source_maps WHERE project_id = ?
         GROUP BY \`release\` ORDER BY uploadedAt DESC, \`release\``,
        [projectId],
      ),

    deleteSourceMaps: (projectId, release) =>
      db.transaction(async (tx) => {
        await tx.run(
          `DELETE p FROM bugtrail_source_map_parts p JOIN bugtrail_source_maps m ON m.id = p.map_id
           WHERE m.project_id = ? AND m.\`release\` = ?`,
          [projectId, release],
        );
        const { affectedRows } = await tx.run(
          'DELETE FROM bugtrail_source_maps WHERE project_id = ? AND `release` = ?',
          [projectId, release],
        );
        return affectedRows;
      }),
  };
}
