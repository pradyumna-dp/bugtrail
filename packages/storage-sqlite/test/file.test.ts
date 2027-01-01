import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runStorageAdapterTests } from 'bugtrail-testkit';
import { afterAll, expect, it } from 'vitest';
import { openSqliteFile, type SqliteFile } from '../src/file.js';
import { migrate, sqliteStorage } from '../src/index.js';
import { MIGRATIONS } from '../src/migrations.generated.js';
import { runMigrationTests } from './migration-tests.js';

const folder = mkdtempSync(join(tmpdir(), 'bugtrail-sqlite-'));
const opened: SqliteFile[] = [];
const open = (name: string) => {
  const db = openSqliteFile(join(folder, name));
  opened.push(db);
  return db;
};
afterAll(() => {
  for (const db of opened) db.close();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

runStorageAdapterTests({
  name: 'SQLite file',
  async createStorage() {
    const db = open('contract.db');
    await migrate(db);
    return sqliteStorage(db);
  },
});

runMigrationTests({ old: open('old.db'), db: open('empty.db') });

it('undoes a whole batch when one statement fails, and can go on', async () => {
  const db = open('batch.db');
  await db.prepare('CREATE TABLE t (id INTEGER PRIMARY KEY)').run();
  const insert = (id: number) => db.prepare('INSERT INTO t VALUES (?)').bind(id);
  await expect(db.batch([insert(1), insert(2), insert(1)])).rejects.toThrow('UNIQUE');
  expect((await db.prepare('SELECT * FROM t').all()).results).toEqual([]);

  const [, both] = await db.batch([insert(1), db.prepare('INSERT INTO t VALUES (2), (3)')]);
  expect(both?.meta.changes).toBe(2);
  const removed = await db.prepare('DELETE FROM t WHERE id > ? RETURNING id').bind(1).all();
  expect(removed).toEqual({ results: [{ id: 2 }, { id: 3 }], meta: { changes: 2 } });
  expect(() => db.prepare('SELECT ?').bind(undefined)).toThrow('undefined');
});

it('keeps the data, and lets two connections write to one file', async () => {
  const [one, two] = [open('shared.db'), open('shared.db')];
  await migrate(one);
  expect((await migrate(two)).applied).toEqual([]);
  const storages = [sqliteStorage(one), sqliteStorage(two)];
  await Promise.all(Array.from({ length: 50 }, (_, i) => storages[i % 2]?.addDropped('p', 1, 1)));
  one.close();
  opened.splice(opened.indexOf(one), 1);
  expect((await sqliteStorage(open('shared.db')).getUsage('p', 1)).dropped).toBe(50);
});

it('says how much is in use, and less after a delete', async () => {
  const db = open('size.db');
  await migrate(db);
  const empty = (await db.size?.()) ?? 0;
  await db.prepare('CREATE TABLE big (text TEXT)').run();
  for (let i = 0; i < 20; i++) {
    await db.prepare('INSERT INTO big VALUES (?)').bind('x'.repeat(50_000)).run();
  }
  const full = (await sqliteStorage(db).getDatabaseSize?.()) ?? 0;
  expect(full - empty).toBeGreaterThan(1_000_000);
  await db.prepare('DELETE FROM big').run();
  expect((await db.size?.()) ?? 0).toBeLessThan(empty + 50_000);
});

const files = import.meta.glob<string>('../migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});
it('embeds the same SQL as the published files', () => {
  const published = Object.entries(files).map(([path, sql]) => ({
    name: path.split('/').pop(),
    sql,
  }));
  expect(MIGRATIONS).toEqual(published);
});
