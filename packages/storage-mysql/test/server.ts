import { createPool, type Pool } from 'mysql2/promise';
import { afterAll } from 'vitest';
import { mysqlDatabase } from '../src/index.js';

/** A MySQL server to make test databases on, such as mysql://root@127.0.0.1:3306. */
export const SERVER = process.env.BUGTRAIL_TEST_MYSQL_URL;

const pools: Pool[] = [];
const made: string[] = [];
afterAll(async () => {
  await Promise.all(pools.map((pool) => pool.end()));
  if (made.length === 0) return;
  const admin = createPool(SERVER ?? '');
  await Promise.all(made.map((name) => admin.query(`DROP DATABASE ${name}`)));
  await admin.end();
});

/** A new, empty database, deleted after the tests of this file. */
export async function newDatabase(options = '') {
  const name = `bugtrail_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = createPool(SERVER ?? '');
  await admin.query(`CREATE DATABASE ${name} ${options}`);
  await admin.end();
  made.push(name);
  const address = new URL(SERVER ?? '');
  address.pathname = `/${name}`;
  // Hyperdrive does not take rows from a procedure either.
  const flags = ['-MULTI_RESULTS', '-PS_MULTI_RESULTS'];
  const pool = createPool({ uri: address.href, connectionLimit: 10, flags });
  pools.push(pool);
  return { name, address: address.href, pool, db: mysqlDatabase(pool) };
}
