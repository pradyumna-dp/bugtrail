import { Pool } from 'pg';
import { afterAll } from 'vitest';
import { postgresDatabase } from '../src/index.js';

/** A Postgres server to make test databases on, such as postgres://me@127.0.0.1:5432/postgres. */
export const SERVER = process.env.BUGTRAIL_TEST_POSTGRES_URL;

const pools: Pool[] = [];
const made: string[] = [];
afterAll(async () => {
  await Promise.all(pools.map((pool) => pool.end()));
  const admin = new Pool({ connectionString: SERVER });
  await Promise.all(made.map((name) => admin.query(`DROP DATABASE ${name} WITH (FORCE)`)));
  await admin.end();
});

/** A new, empty database, deleted after the tests of this file. */
export async function newDatabase() {
  const name = `bugtrail_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: SERVER });
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  made.push(name);
  const address = new URL(SERVER ?? '');
  address.pathname = `/${name}`;
  const pool = new Pool({ connectionString: address.href, max: 10 });
  pools.push(pool);
  return { address: address.href, pool, db: postgresDatabase(pool) };
}
