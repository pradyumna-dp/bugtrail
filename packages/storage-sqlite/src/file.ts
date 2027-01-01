import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { databaseFrom, type SqliteDatabase, type SqliteResult } from './database.js';

export interface SqliteFile extends SqliteDatabase {
  /** Writes what is left and releases the file. Nothing can use the database after this. */
  close(): void;
}

/** How long to wait for another process that is writing to the same file. */
const BUSY_MS = 5_000;

/**
 * Opens a SQLite database in a file, and creates it when there is none. Needs Node 22.19 or newer, and
 * a disk that stays: not a cloud function. Several processes on one machine can share the file.
 */
export function openSqliteFile(path: string): SqliteFile {
  const db = new DatabaseSync(path);
  // Lets others read while one writes, and makes each write much faster.
  db.exec(
    `PRAGMA busy_timeout = ${BUSY_MS}; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL`,
  );

  type Row = Record<string, unknown>;
  const changes = db.prepare('SELECT changes() AS changes');
  const run = (statement: StatementSync, values: (string | number | null)[]): SqliteResult<Row> => {
    if (statement.columns().length === 0) {
      return { results: [], meta: { changes: Number(statement.run(...values).changes) } };
    }
    const results = statement.all(...values).map((row) => ({ ...row }));
    return { results, meta: { changes: (changes.get() as { changes: number }).changes } };
  };

  const database = databaseFrom(async (statements, inTransaction) => {
    const runAll = () => statements.map(({ sql, values }) => run(db.prepare(sql), values));
    if (!inTransaction) return runAll();
    // Nothing else can run in between, because all of this happens without waiting.
    db.exec('BEGIN IMMEDIATE');
    try {
      const results = runAll();
      db.exec('COMMIT');
      return results;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  });
  return { ...database, close: () => db.close() };
}
