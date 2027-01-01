import type { PostgresPool } from 'bugtrail-storage-postgres';
import { Pool } from 'pg';
import { parseAddress, postgresOptions } from './databases.js';

/**
 * Connections to Postgres for `postgresDatabase()`, encrypted unless the address says otherwise. Needs
 * the package `pg`.
 */
export function postgresPool(address: string | undefined, options: { max?: number } = {}) {
  const parsed = parseAddress(address ?? '', 'BUGTRAIL_DATABASE_URL');
  const pool: PostgresPool & { end(): Promise<void> } = new Pool({
    ...postgresOptions(parsed),
    connectionTimeoutMillis: 10_000,
    ...options,
  });
  return pool;
}
