import { codeOf, type MysqlDatabase, type Queries } from './database.js';
import { MIGRATIONS } from './migrations.generated.js';

export interface MigrateResult {
  /** Names of the migrations this call applied; empty when the database was up to date. */
  applied: string[];
}

interface Recorded {
  name: string;
  checksum: string;
  done: number;
  finished: number;
}

/** How long a server waits for another one that is migrating the same database. */
const WAIT_SECONDS = 300;

/**
 * What MySQL says when a statement happened before, but nobody noted it: the table, column, index or
 * procedure is there already, or the thing to drop is gone.
 */
const HAPPENED_BEFORE = new Set([
  'ER_TABLE_EXISTS_ERROR',
  'ER_DUP_FIELDNAME',
  'ER_DUP_KEYNAME',
  'ER_SP_ALREADY_EXISTS',
  'ER_CANT_DROP_FIELD_OR_KEY',
]);

/**
 * Applies every missing migration. MySQL cannot undo a change to a table, so this notes each statement
 * that worked: after a failure, fix the cause and run it again, and it goes on where it stopped. Several
 * servers can call it at the same time.
 */
export function migrate(db: MysqlDatabase): Promise<MigrateResult> {
  return applyMigrations(db, MIGRATIONS);
}

export function applyMigrations(
  db: MysqlDatabase,
  migrations: readonly { name: string; sql: string }[],
): Promise<MigrateResult> {
  return db.session(async (session) => {
    // Belongs to this connection, and ends with it. The name is for the whole server.
    const lock = "concat('bugtrail:', left(sha2(database(), 256), 40))";
    const got = await session.first<{ got: number | null }>(
      `SELECT get_lock(${lock}, ${WAIT_SECONDS}) AS got`,
    );
    if (got?.got !== 1) throw new Error('Another server has been migrating this database for long');
    try {
      return await applyInTurn(session, migrations);
    } finally {
      await session.rows(`SELECT release_lock(${lock})`).catch(() => {});
    }
  });
}

async function applyInTurn(
  session: Queries,
  migrations: readonly { name: string; sql: string }[],
): Promise<MigrateResult> {
  await session.run(
    `CREATE TABLE IF NOT EXISTS bugtrail_migrations (
       name varchar(200) NOT NULL PRIMARY KEY,
       checksum varchar(64) NOT NULL,
       done int NOT NULL,
       finished boolean NOT NULL DEFAULT false,
       applied_at bigint NOT NULL
     ) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin`,
  );
  const applied: string[] = [];
  for (const { name, sql } of migrations) {
    const checksum = await sha256Hex(sql);
    const before = await session.first<Recorded>(
      'SELECT name, checksum, done, finished FROM bugtrail_migrations WHERE name = ?',
      [name],
    );
    if (before?.finished) {
      if (before.checksum === checksum) continue;
      throw new Error(`Migration ${name} was changed after it was applied to this database`);
    }
    if (!before) {
      await session.run(
        'INSERT INTO bugtrail_migrations (name, checksum, done, applied_at) VALUES (?, ?, 0, ?)',
        [name, checksum, Date.now()],
      );
    }
    const statements = splitStatements(sql);
    const start = before?.done ?? 0;
    for (let i = start; i < statements.length; i++) {
      try {
        await session.run(statements[i] as string);
      } catch (error) {
        const mayHaveHappened = before && i === start && HAPPENED_BEFORE.has(codeOf(error) ?? '');
        if (!mayHaveHappened) {
          const text = (error as Error).message;
          throw new Error(`Migration ${name} failed at statement ${i + 1}: ${text}`, {
            cause: error,
          });
        }
      }
      await session.run('UPDATE bugtrail_migrations SET done = ? WHERE name = ?', [i + 1, name]);
    }
    await session.run(
      'UPDATE bugtrail_migrations SET finished = true, checksum = ?, applied_at = ? WHERE name = ?',
      [checksum, Date.now(), name],
    );
    applied.push(name);
  }
  return { applied };
}

export async function missingMigrations(db: MysqlDatabase): Promise<string[]> {
  const names = MIGRATIONS.map(({ name }) => name as string);
  try {
    const rows = await db.rows<{ name: string }>(
      'SELECT name FROM bugtrail_migrations WHERE finished',
    );
    const recorded = new Set(rows.map(({ name }) => name));
    return names.filter((name) => !recorded.has(name));
  } catch (error) {
    if (codeOf(error) === 'ER_NO_SUCH_TABLE') return names;
    throw error;
  }
}

/** Our own files only: a blank line, and nothing else, ends each statement. */
export function splitStatements(sql: string): string[] {
  return sql
    .replaceAll('\r\n', '\n')
    .split(/\n{2,}/)
    .map((part) =>
      part
        .replace(/^\s*--.*$/gm, '')
        .trim()
        .replace(/;$/, ''),
    )
    .filter(Boolean);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
