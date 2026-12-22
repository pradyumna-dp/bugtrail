import { env } from 'cloudflare:workers';
import { SchemaOutdatedError } from 'bugtrail-core';
import { expect, it } from 'vitest';
import init from '../migrations/0001_init.sql?raw';
import { d1Storage, migrate } from '../src/index.js';
import { MIGRATIONS } from '../src/migrations.generated.js';

const db = env.EMPTY_DB;

it('refuses an empty database, migrates it once, and never touches other tables', async () => {
  const storage = d1Storage(db);
  await db.prepare('CREATE TABLE orders (id INTEGER)').run();
  await expect(storage.checkSchema()).rejects.toThrow(SchemaOutdatedError);
  await expect(storage.checkSchema()).rejects.toThrow('Run migrate()');

  expect(await migrate(db)).toEqual({ applied: MIGRATIONS.map((m) => m.name) });
  await expect(storage.checkSchema()).resolves.toBeUndefined();
  expect(await migrate(db)).toEqual({ applied: [] });

  const { results } = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all<{ name: string }>();
  const own = results.map((r) => r.name).filter((name) => !/^(_cf_|sqlite_)/.test(name));
  expect(own.filter((name) => !name.startsWith('bugtrail_'))).toEqual(['orders']);
});

it('notices a migration that was edited after it was applied', async () => {
  await migrate(db);
  await db.prepare("UPDATE bugtrail_migrations SET checksum = 'other'").run();
  await expect(migrate(db)).rejects.toThrow('was changed after it was applied');
});

it('embeds the same SQL as the published files', () => {
  expect(MIGRATIONS[0].sql).toBe(init);
});
