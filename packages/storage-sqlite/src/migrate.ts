import type { SqliteDatabase } from './database.js';
import { MIGRATIONS } from './migrations.generated.js';

export interface MigrateResult {
  /** Names of the migrations this call applied; empty when the database was up to date. */
  applied: string[];
}

/**
 * Applies every missing migration. Each one runs in a transaction together with its record in
 * bugtrail_migrations, so a failed migration leaves nothing behind.
 */
export function migrate(db: SqliteDatabase): Promise<MigrateResult> {
  return applyMigrations(db, MIGRATIONS);
}

export async function applyMigrations(
  db: SqliteDatabase,
  migrations: readonly { name: string; sql: string }[],
): Promise<MigrateResult> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS bugtrail_migrations (
        name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at INTEGER NOT NULL
      )`,
    )
    .run();
  const { results } = await db
    .prepare('SELECT name, checksum FROM bugtrail_migrations')
    .all<{ name: string; checksum: string }>();
  const recorded = new Map(results.map((row) => [row.name, row.checksum]));

  const applied: string[] = [];
  for (const { name, sql } of migrations) {
    const checksum = await sha256Hex(sql);
    const existing = recorded.get(name);
    if (existing === checksum) continue;
    if (existing !== undefined) {
      throw new Error(`Migration ${name} was changed after it was applied to this database`);
    }
    await db.batch([
      ...splitStatements(sql).map((statement) => db.prepare(statement)),
      db
        .prepare('INSERT INTO bugtrail_migrations (name, checksum, applied_at) VALUES (?, ?, ?)')
        .bind(name, checksum, Date.now()),
    ]);
    applied.push(name);
  }
  return { applied };
}

export async function missingMigrations(db: SqliteDatabase): Promise<string[]> {
  const table = await db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bugtrail_migrations'")
    .first();
  if (!table) return MIGRATIONS.map((m) => m.name);
  const { results } = await db
    .prepare('SELECT name FROM bugtrail_migrations')
    .all<{ name: string }>();
  const recorded = new Set(results.map((row) => row.name));
  return MIGRATIONS.map((m) => m.name).filter((name) => !recorded.has(name));
}

/** Our own files only: full-line comments, and no semicolon at a line end inside a statement. */
function splitStatements(sql: string): string[] {
  return sql
    .replace(/^\s*--.*$/gm, '')
    .split(/;\s*$/m)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
