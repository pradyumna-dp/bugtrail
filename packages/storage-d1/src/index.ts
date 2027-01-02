import type { D1Database } from '@cloudflare/workers-types';
import type { StorageAdapter } from 'bugtrail-core';
import {
  type MigrateResult,
  migrate as migrateSqlite,
  sqliteStorage,
} from 'bugtrail-storage-sqlite';

export type { MigrateResult } from 'bugtrail-storage-sqlite';

/**
 * Applies every missing migration. Each one runs in a transaction together with its record in
 * bugtrail_migrations, so a failed migration leaves nothing behind.
 */
export function migrate(db: D1Database): Promise<MigrateResult> {
  return migrateSqlite(db);
}

/** Stores Bugtrail data in a Cloudflare D1 database. Run migrate() on the database first. */
export function d1Storage(db: D1Database): StorageAdapter {
  return sqliteStorage(db);
}
