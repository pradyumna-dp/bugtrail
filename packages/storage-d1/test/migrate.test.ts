import { env } from 'cloudflare:workers';
import { SchemaOutdatedError } from 'bugtrail-core';
import { expect, it } from 'vitest';
import { d1Storage, migrate } from '../src/index.js';
import { applyMigrations } from '../src/migrate.js';
import { MIGRATIONS } from '../src/migrations.generated.js';

const db = env.EMPTY_DB;
const files = import.meta.glob<string>('../migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

it('upgrades a database that already holds data', async () => {
  const old = env.OLD_DB;
  expect((await applyMigrations(old, MIGRATIONS.slice(0, 1))).applied).toHaveLength(1);
  await old
    .prepare(
      `INSERT INTO bugtrail_events (project_id, id, issue_id, occurred_at, received_at, payload)
       VALUES ('p', 'e', 'i', 1, 2, '{"error":{},"release":"1.2.0","platform":"web"}')`,
    )
    .run();
  const storage = d1Storage(old);
  await expect(storage.checkSchema()).rejects.toThrow(
    '0002_usage_and_retention.sql, 0003_repeats.sql, 0004_accounts.sql, 0005_statuses.sql, 0006_trends.sql, 0007_public_keys.sql',
  );

  expect(await migrate(old)).toEqual({ applied: MIGRATIONS.slice(1).map((m) => m.name) });
  await expect(storage.checkSchema()).resolves.toBeUndefined();
  expect(await storage.getEvent('e', ['p'])).toMatchObject({ issueId: 'i', receivedAt: 2 });
  // What newer versions keep separately is filled in from the events already there.
  const facets = await old.prepare('SELECT * FROM bugtrail_issue_facets').all();
  const counts = await old.prepare('SELECT * FROM bugtrail_counts ORDER BY scope').all();
  expect(counts.results).toEqual([
    { scope: 'issue:i', hour: 0, count: 1 },
    { scope: 'project:p:web', hour: 0, count: 1 },
  ]);
  expect(facets.results).toMatchObject([{ issue_id: 'i', kind: 'release', value: '1.2.0' }]);
});

it('refuses an empty database, migrates it once, and never touches other tables', async () => {
  const storage = d1Storage(db);
  await db.prepare('CREATE TABLE orders (id INTEGER)').run();
  await expect(storage.checkSchema()).rejects.toThrow(SchemaOutdatedError);
  await expect(storage.checkSchema()).rejects.toThrow('Run "bugtrail migrate"');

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
  const published = Object.entries(files).map(([path, sql]) => ({
    name: path.split('/').pop(),
    sql,
  }));
  expect(MIGRATIONS).toEqual(published);
});
