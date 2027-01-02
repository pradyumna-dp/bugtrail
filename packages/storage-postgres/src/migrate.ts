import type { PostgresDatabase, Queries } from './database.js';
import { MIGRATIONS } from './migrations.generated.js';

export interface MigrateResult {
  /** Names of the migrations this call applied; empty when the database was up to date. */
  applied: string[];
}

/** Any number will do, as long as every version of Bugtrail uses the same one. */
const LOCK = 7_283_419_220_511;

/**
 * Creates the schema "bugtrail" and applies every missing migration. Each one runs in a transaction
 * together with its record, so a failed migration leaves nothing behind. Several servers can call it
 * at the same time.
 */
export function migrate(db: PostgresDatabase): Promise<MigrateResult> {
  return applyMigrations(db, MIGRATIONS);
}

export async function applyMigrations(
  db: PostgresDatabase,
  migrations: readonly { name: string; sql: string }[],
): Promise<MigrateResult> {
  const applied: string[] = [];
  for (const { name, sql } of migrations) {
    const checksum = await sha256Hex(sql);
    const isNew = await db.transaction(async (tx) => {
      // Until the end of this transaction. Another server that migrates waits here.
      await tx.run('SELECT pg_advisory_xact_lock($1)', [LOCK]);
      if (!(await hasTable(tx))) {
        // Looked up first: creating it needs a permission, even when it is there already.
        const schema = await tx.first("SELECT FROM pg_namespace WHERE nspname = 'bugtrail'");
        if (!schema) await tx.run('CREATE SCHEMA bugtrail');
        await tx.run(
          `CREATE TABLE bugtrail.migrations (
             name text PRIMARY KEY, checksum text NOT NULL, applied_at bigint NOT NULL
           )`,
        );
      }
      const existing = await tx.first<{ checksum: string }>(
        'SELECT checksum FROM bugtrail.migrations WHERE name = $1',
        [name],
      );
      if (existing && existing.checksum !== checksum) {
        throw new Error(`Migration ${name} was changed after it was applied to this database`);
      }
      if (existing) return false;
      // Without values, one call can hold many statements.
      await tx.run(sql);
      await tx.run(
        'INSERT INTO bugtrail.migrations (name, checksum, applied_at) VALUES ($1, $2, $3)',
        [name, checksum, Date.now()],
      );
      return true;
    });
    if (isNew) applied.push(name);
  }
  return { applied };
}

export async function missingMigrations(db: PostgresDatabase): Promise<string[]> {
  const names = MIGRATIONS.map(({ name }) => name as string);
  if (!(await hasTable(db))) return names;
  const rows = await db.rows<{ name: string }>('SELECT name FROM bugtrail.migrations');
  const recorded = new Set(rows.map(({ name }) => name));
  return names.filter((name) => !recorded.has(name));
}

async function hasTable(db: Queries): Promise<boolean> {
  const row = await db.first<{ found: boolean }>(
    "SELECT to_regclass('bugtrail.migrations') IS NOT NULL AS found",
  );
  return row?.found === true;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
