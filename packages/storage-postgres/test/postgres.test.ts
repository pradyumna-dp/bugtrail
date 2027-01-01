import type { RecordEventInput, StorageAdapter } from 'bugtrail-core';
import { Client, Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { migrate, postgresDatabase, postgresStorage } from '../src/index.js';
import { applyMigrations } from '../src/migrate.js';
import { MIGRATIONS } from '../src/migrations.generated.js';
import { newDatabase, SERVER } from './server.js';

const T0 = Date.UTC(2026, 0, 1);
const DAY_MS = 86_400_000;

function occurrence(projectId: string, issueId: string, more: object = {}): RecordEventInput {
  const id = crypto.randomUUID();
  const error = { type: 'Error', message: 'boom' };
  return {
    issue: { id: issueId, fingerprint: issueId, type: 'Error', message: 'boom', culprit: null },
    event: {
      id,
      projectId,
      occurredAt: T0,
      receivedAt: T0,
      payload: { eventId: id, timestamp: '2026-01-01T00:00:00Z', platform: 'node', error, ...more },
    },
    person: null,
    contentHash: null,
    repeatWindowMs: 60_000,
    maxEventsPerDay: 1_000_000,
  };
}

async function newProject(storage: StorageAdapter): Promise<string> {
  const id = crypto.randomUUID();
  await storage.createProject({ id, name: 'Shop', createdAt: T0 });
  return id;
}

it('embeds the same SQL as the published files', () => {
  const files = import.meta.glob<string>('../migrations/*.sql', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  const published = Object.entries(files).map(([path, sql]) => ({
    name: path.split('/').pop(),
    sql,
  }));
  expect(MIGRATIONS).toEqual(published);
});

describe.runIf(SERVER)('migrations', () => {
  it('refuses an empty database, migrates it once, and never touches other tables', async () => {
    const { db, pool } = await newDatabase();
    const storage = postgresStorage(db);
    await pool.query('CREATE TABLE orders (id integer)');
    await expect(storage.checkSchema()).rejects.toThrow('Run "bugtrail migrate"');
    expect(await migrate(db)).toEqual({ applied: MIGRATIONS.map(({ name }) => name) });
    await expect(storage.checkSchema()).resolves.toBeUndefined();
    expect(await migrate(db)).toEqual({ applied: [] });
    const { rows } = await pool.query(
      `SELECT tablename FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
         AND schemaname <> 'bugtrail'`,
    );
    expect(rows).toEqual([{ tablename: 'orders' }]);
  });

  it('works when several servers start at once', async () => {
    const { db, address } = await newDatabase();
    const other = new Pool({ connectionString: address });
    const results = await Promise.all([db, postgresDatabase(other), db, db].map(migrate));
    await other.end();
    expect(results.flatMap(({ applied }) => applied)).toEqual(MIGRATIONS.map(({ name }) => name));
  });

  it('upgrades a database that holds data, and undoes a migration that fails', async () => {
    const { db, pool } = await newDatabase();
    await migrate(db);
    const storage = postgresStorage(db);
    const project = await newProject(storage);
    await storage.recordEvent(occurrence(project, 'i1'));
    const next = {
      name: '0002_next.sql',
      sql: "-- A comment; with a semicolon\nALTER TABLE bugtrail.events ADD COLUMN extra text NOT NULL DEFAULT 'x';\nCREATE INDEX extra ON bugtrail.events (extra);",
    };
    const broken = {
      name: '0003_broken.sql',
      sql: 'CREATE TABLE bugtrail.half (id int);\nSELECT 1 / 0;',
    };
    await expect(applyMigrations(db, [...MIGRATIONS, next, broken])).rejects.toThrow('division');
    const { rows } = await pool.query(
      "SELECT extra, to_regclass('bugtrail.half') AS half FROM bugtrail.events",
    );
    expect(rows).toEqual([{ extra: 'x', half: null }]);
    expect((await applyMigrations(db, [...MIGRATIONS, next])).applied).toEqual([]);
    expect((await storage.recordEvent(occurrence(project, 'i1'))).result).toBe('stored');

    const changed = { ...next, sql: 'SELECT 1' };
    await expect(applyMigrations(db, [changed])).rejects.toThrow(
      'was changed after it was applied',
    );
  });

  it('needs no right to create a schema that is there already', async () => {
    const { pool, address } = await newDatabase();
    const name = `limited_${crypto.randomUUID().slice(0, 8)}`;
    await pool.query(`CREATE ROLE ${name} LOGIN`);
    await pool.query(`CREATE SCHEMA bugtrail AUTHORIZATION ${name}`);
    const limited = new URL(address);
    limited.username = name;
    const own = new Pool({ connectionString: limited.href });
    try {
      const db = postgresDatabase(own);
      expect((await migrate(db)).applied).toHaveLength(MIGRATIONS.length);
      const storage = postgresStorage(db);
      const project = await newProject(storage);
      expect((await storage.recordEvent(occurrence(project, 'i'))).result).toBe('stored');
    } finally {
      await own.end();
      await pool.query(`DROP OWNED BY ${name}`);
      await pool.query(`DROP ROLE ${name}`);
    }
  });
});

describe.runIf(SERVER)('events', () => {
  async function start() {
    const made = await newDatabase();
    await migrate(made.db);
    return { ...made, storage: postgresStorage(made.db) };
  }

  it('stores text that Postgres refuses, and keeps the order of tags', async () => {
    const { storage } = await start();
    const project = await newProject(storage);
    const input = occurrence(project, 'odd', {
      error: { type: 'Error', message: 'a\0b \ud83d \\u0000 \ud83d\udc1b "quoted"' },
      tags: { zebra: '1', apple: '\0', 'k\0ey': '\udc1b', b: '2' },
      release: '1\0.0',
    });
    input.issue.message = 'a\0b \ud83d';
    expect((await storage.recordEvent(input)).result).toBe('stored');
    const event = await storage.getEvent(input.event.id, [project]);
    expect(event?.payload.error.message).toBe('ab \ufffd \\u0000 \ud83d\udc1b "quoted"');
    expect(Object.entries(event?.payload.tags ?? {})).toEqual([
      ['zebra', '1'],
      ['apple', ''],
      ['key', '\ufffd'],
      ['b', '2'],
    ]);
    expect(await storage.getIssue('odd')).toMatchObject({
      message: 'ab \ufffd',
      lastRelease: '1.0',
    });
    expect(await storage.countEvents(project, { text: 'QUOTED' })).toEqual({
      events: 1,
      issues: 1,
    });
    for (const text of ['\\u0000 \ud83d\udc1b "Q', 'sAGe', 'K\0EY']) {
      const found = text === 'sAGe' || text === 'K\0EY' ? 0 : 1;
      expect(await storage.countEvents(project, { text })).toMatchObject({ events: found });
    }
    expect(await storage.countEvents(project, { text: '100%_' })).toEqual({ events: 0, issues: 0 });
  });

  it('keeps every count right while many servers write and delete', async () => {
    const { storage, address, pool } = await start();
    const second = new Pool({ connectionString: address, max: 10 });
    const storages = [storage, postgresStorage(postgresDatabase(second))];
    const projects = [await newProject(storage), await newProject(storage)];
    const at = (i: number) => T0 + (i % 4) * DAY_MS;
    const write = async (i: number) => {
      const project = projects[i % 2] as string;
      const input = occurrence(project, `${project}-${i % 7}`, { userId: `u${i % 5}` });
      input.event.occurredAt = input.event.receivedAt = at(i);
      input.person = `u${i % 5}`;
      // Each of these arrives twice, at two servers.
      await Promise.all(storages.map((s) => s.recordEvent(input)));
    };
    const work = async (jobs: (() => Promise<unknown>)[]) => {
      const queue = [...jobs];
      await Promise.all(
        Array.from({ length: 20 }, async () => {
          for (let job = queue.shift(); job; job = queue.shift()) await job();
        }),
      );
    };
    const some = Array.from({ length: 200 }, (_, i) => i);
    await work(some.map((i) => () => write(i)));
    const usage = await Promise.all(
      projects.flatMap((p) => [0, 1, 2, 3].map((d) => storage.getUsage(p, T0 / DAY_MS + d))),
    );
    expect(usage.reduce((sum, { stored }) => sum + stored, 0)).toBe(200);
    const { rows: counted } = await pool.query(
      'SELECT sum(event_count)::int AS events, sum(user_count)::int AS users FROM bugtrail.issues',
    );
    // 14 issues, and every one of the 5 people met each of them.
    expect(counted).toEqual([{ events: 200, users: 70 }]);

    const deletes = Array.from({ length: 12 }, (_, i) => async () => {
      const s = storages[i % 2] as StorageAdapter;
      const project = projects[i % 2] as string;
      await s.deleteExpired({
        now: T0,
        eventsBefore: T0 + 1,
        issuesBefore: T0 + DAY_MS,
        limit: 20,
      });
      await s.deleteEvents(project, { userId: 'u3' }, 10);
      await s.forgetPerson(project, 'u4');
      await s.changeStatuses(project, [
        {
          id: crypto.randomUUID(),
          issueId: `${project}-1`,
          to: i % 4 < 2 ? 'resolved' : 'open',
          at: T0,
          by: null,
          note: null,
        },
      ]);
      await s.deleteOldestEvents?.(3);
    });
    await work(
      some
        .flatMap((i) => [() => write(i), ...(i % 17 === 0 ? [deletes[i / 17]] : [])])
        .filter((job) => job !== undefined),
    );
    const { rows: waits } = await pool.query(
      'SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()',
    );
    await second.end();
    expect(waits).toEqual([{ deadlocks: 0 }]);

    const wrong = async (sql: string) => (await pool.query(sql)).rows;
    // The space of each project is exactly that of its events.
    expect(
      await wrong(`SELECT p.id, p.event_bytes, sum(e.bytes) FROM bugtrail.projects p
        LEFT JOIN bugtrail.events e ON e.project_id = p.id GROUP BY p.id
        HAVING p.event_bytes <> coalesce(sum(e.bytes), 0)`),
    ).toEqual([]);
    expect(
      await wrong(`SELECT i.id, i.user_count FROM bugtrail.issues i WHERE i.user_count <>
        (SELECT count(*) FROM bugtrail.issue_users u WHERE u.issue_id = i.id)`),
    ).toEqual([]);
    for (const table of ['events', 'issue_users', 'issue_facets', 'status_changes']) {
      expect(
        await wrong(`SELECT issue_id FROM bugtrail.${table}
          WHERE issue_id NOT IN (SELECT id FROM bugtrail.issues)`),
      ).toEqual([]);
    }
    expect(
      await wrong(`SELECT i.id, i.status, c.to_status FROM bugtrail.issues i JOIN LATERAL (
        SELECT to_status FROM bugtrail.status_changes WHERE issue_id = i.id ORDER BY seq DESC LIMIT 1
        ) c ON c.to_status <> i.status`),
    ).toEqual([]);
  });

  it('says that space is free right after a delete, which the files do not show', async () => {
    const { storage } = await start();
    const project = await newProject(storage);
    for (let i = 0; i < 30; i++) {
      const input = occurrence(project, 'big', { context: { text: 'x'.repeat(40_000) } });
      input.event.receivedAt = T0 + i;
      await storage.recordEvent(input);
    }
    const before = (await storage.getDatabaseSize?.()) ?? 0;
    expect(before).toBeGreaterThan(1_200_000);
    const { events, bytes } = (await storage.deleteOldestEvents?.(20)) ?? { events: 0, bytes: 0 };
    expect(events).toBe(20);
    expect(bytes).toBeLessThan(before - 750_000);
    expect(await storage.deleteProject(project, 100)).toBe(true);
  });

  it('goes on after the server ends its connections', async () => {
    const { storage, pool } = await start();
    const project = await newProject(storage);
    await Promise.all([1, 2, 3].map(() => storage.listProjects('all')));
    const admin = new Client({ connectionString: SERVER });
    await admin.connect();
    await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1', [
      (await pool.query('SELECT current_database() AS name')).rows[0].name,
    ]);
    await admin.end();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await storage.recordEvent(occurrence(project, 'i'))).result).toBe('stored');
  });

  it('works with a new connection for each query, as in a Worker', async () => {
    const { address } = await start();
    let open = 0;
    const db = postgresDatabase(() => {
      open += 1;
      const client = new Client({ connectionString: address });
      client.once('end', () => {
        open -= 1;
      });
      return client;
    });
    const storage = postgresStorage(db);
    const project = await newProject(storage);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => storage.recordEvent(occurrence(project, 'i'))),
    );
    expect(results.filter(({ isNew }) => isNew)).toHaveLength(1);
    await expect(db.run('SELECT nonsense')).rejects.toThrow('nonsense');
    await expect(
      db.transaction(async (tx) => {
        await tx.run('DELETE FROM bugtrail.projects');
        throw new Error('changed my mind');
      }),
    ).rejects.toThrow('changed my mind');
    expect(await storage.listProjects('all')).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(open).toBe(0);
  });
});
