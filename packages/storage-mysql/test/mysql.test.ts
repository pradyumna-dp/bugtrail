import type { RecordEventInput, StorageAdapter } from 'bugtrail-core';
import { createConnection, createPool } from 'mysql2/promise';
import { describe, expect, it } from 'vitest';
import { fill, tuples } from '../src/database.js';
import { migrate, mysqlDatabase, mysqlStorage } from '../src/index.js';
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
    // Not the default of MySQL 8, but common in databases that were upgraded.
    const { db, pool } = await newDatabase('CHARACTER SET latin1');
    const storage = mysqlStorage(db);
    await pool.query('CREATE TABLE orders (id int)');
    await expect(storage.checkSchema()).rejects.toThrow('Run "bugtrail migrate"');
    expect(await migrate(db)).toEqual({ applied: MIGRATIONS.map(({ name }) => name) });
    await expect(storage.checkSchema()).resolves.toBeUndefined();
    expect(await migrate(db)).toEqual({ applied: [] });
    const [tables] = await pool.query(
      `SELECT table_name AS name FROM information_schema.tables
       WHERE table_schema = database() AND table_name NOT LIKE 'bugtrail|_%' ESCAPE '|'`,
    );
    expect(tables).toEqual([{ name: 'orders' }]);
    const project = await newProject(storage);
    const input = occurrence(project, 'emoji');
    input.issue.message = '\ud83d\udc1b';
    await storage.recordEvent(input);
    expect(await storage.getIssue('emoji')).toMatchObject({ message: '\ud83d\udc1b' });
  });

  it('works when several servers start at once', async () => {
    const { db, address } = await newDatabase();
    const other = createPool(address);
    const results = await Promise.all([db, mysqlDatabase(other), db, db].map(migrate));
    await other.end();
    expect(results.flatMap(({ applied }) => applied)).toEqual(MIGRATIONS.map(({ name }) => name));
  });

  it('goes on after a statement that failed, also when nobody noted the last one', async () => {
    const { db, pool } = await newDatabase();
    await migrate(db);
    const storage = mysqlStorage(db);
    const project = await newProject(storage);
    await storage.recordEvent(occurrence(project, 'i1'));
    const sql = (last: string) =>
      `-- A comment; with a semicolon\nALTER TABLE bugtrail_events ADD COLUMN extra int NOT NULL DEFAULT 7;\n\nCREATE INDEX extra ON bugtrail_events (extra);\n\n${last}\n`;
    const broken = { name: '0002_next.sql', sql: sql('CREATE TABLE bugtrail_x (id nonsense);') };
    await expect(applyMigrations(db, [...MIGRATIONS, broken])).rejects.toThrow(
      '0002_next.sql failed at statement 3',
    );
    // As if the server had stopped between the index and the note about it.
    await pool.query("UPDATE bugtrail_migrations SET done = 1 WHERE name = '0002_next.sql'");
    const fixed = { ...broken, sql: sql('CREATE TABLE bugtrail_x (id int);') };
    expect(await applyMigrations(db, [...MIGRATIONS, fixed])).toEqual({ applied: [fixed.name] });
    expect(await applyMigrations(db, [...MIGRATIONS, fixed])).toEqual({ applied: [] });
    const [rows] = await pool.query('SELECT extra FROM bugtrail_events');
    expect(rows).toEqual([{ extra: 7 }]);
    expect((await storage.recordEvent(occurrence(project, 'i1'))).result).toBe('stored');
    const changed = { ...fixed, sql: 'SELECT 1' };
    await expect(applyMigrations(db, [changed])).rejects.toThrow(
      'was changed after it was applied',
    );
  });
});

describe('values in a statement', () => {
  it('puts them where they belong, and refuses what it does not know', () => {
    expect(fill('a = ? AND b IN (?)', [1, ['x', 'y?']])).toBe(
      "a = 1 AND b IN ('x', _utf8mb4 0x793f)",
    );
    expect(fill('a IN (?), ?, ?', [[], null, true])).toBe('a IN (NULL), NULL, 1');
    expect(() => fill('?', [])).toThrow('fewer values');
    expect(() => fill('?', [1, 2])).toThrow('more values');
    for (const value of [undefined, {}, [1], Number.NaN, new Date(), ['a', { b: 1 }]]) {
      expect(() => fill('?', [value])).toThrow('cannot store');
    }
  });

  it.runIf(SERVER)('keeps every character, in every mode of the server', async () => {
    const { address } = await newDatabase();
    const odd = [
      "'",
      '"',
      '\\',
      "\\'",
      "' OR 1=1 -- ",
      '?',
      '%_',
      '\0',
      '\n\r\x1a',
      '`',
      "\u00bf'",
      '\ud83d\udc1b',
      '/*',
      ';',
      '\u{10ffff}',
      'plain',
    ];
    const texts = [
      ...odd,
      ...Array.from({ length: 300 }, (_, i) =>
        Array.from({ length: 8 }, (_, j) => odd[(i * 7 + j * (i % 13) + j) % odd.length]).join(''),
      ),
    ];
    for (const mode of ['', 'NO_BACKSLASH_ESCAPES', 'ANSI_QUOTES,PIPES_AS_CONCAT', 'ANSI']) {
      const connection = await createConnection(address);
      await connection.query(`SET SESSION sql_mode = '${mode}'`);
      await connection.query('CREATE TEMPORARY TABLE t (n int, v text) CHARACTER SET utf8mb4');
      await connection.query(`INSERT INTO t VALUES ${tuples(texts.map((text, n) => [n, text]))}`);
      const [rows] = await connection.query('SELECT v FROM t ORDER BY n');
      expect((rows as { v: string }[]).map(({ v }) => v)).toEqual(texts);
      const [same] = await connection.query(fill('SELECT ? AS a, ? AS b', [texts[20], texts[21]]));
      expect(same).toEqual([{ a: texts[20], b: texts[21] }]);
      await connection.end();
    }
  });
});

describe.runIf(SERVER)('events', () => {
  async function start() {
    const made = await newDatabase();
    await migrate(made.db);
    return { ...made, storage: mysqlStorage(made.db) };
  }

  it('stores and finds odd text, and keeps the order of tags', async () => {
    const { storage } = await start();
    const project = await newProject(storage);
    const message = `a\0b \ud83d \\u0000 \ud83d\udc1b "quoted" it's 100%_|? \\`;
    const input = occurrence(project, 'odd', {
      error: { type: 'Error', message },
      tags: { zebra: '1', apple: '\0', "k'ey": '\udc1b', b: '2' },
      release: "1'.0",
    });
    input.issue.message = message;
    expect((await storage.recordEvent(input)).result).toBe('stored');
    const event = await storage.getEvent(input.event.id, [project]);
    const kept = message.replace('\ud83d ', '\ufffd ');
    expect(event?.payload.error.message).toBe(kept);
    expect(Object.entries(event?.payload.tags ?? {})).toEqual([
      ['zebra', '1'],
      ['apple', '\0'],
      ["k'ey", '\ufffd'],
      ['b', '2'],
    ]);
    expect(await storage.getIssue('odd')).toMatchObject({ message: kept, lastRelease: "1'.0" });
    const person = `O'Neil "\\ ?`;
    await storage.recordEvent(occurrence(project, 'person', { userId: person }));
    await storage.recordEvent(occurrence(project, 'person', { tags: { userId: person } }));
    expect((await storage.countEvents(project, { userId: person })).events).toBe(1);
    const counts = async (text: string) => (await storage.countEvents(project, { text })).events;
    for (const text of ['QUOTED" IT', '100%_|?', '\\u0000 \ud83d\udc1b', '? \\']) {
      expect(await counts(text)).toBe(1);
      expect((await storage.listIssues(project, { limit: 5, text })).items).toHaveLength(1);
    }
    // A name, the ID and the platform are no text of the event, and % is no wildcard.
    for (const text of ['zebra', input.event.id.slice(0, 12), 'node', '100_%', 'a%b']) {
      expect(await counts(text)).toBe(0);
    }
    const change = {
      id: 'c1',
      issueId: 'odd',
      to: 'resolved',
      at: T0,
      by: "O'Neil?",
      note: 'why? \\ ?',
    };
    expect(await storage.changeStatuses(project, [change])).toEqual(['c1']);
    expect(await storage.listStatusChanges('odd')).toMatchObject([
      { by: "O'Neil?", note: 'why? \\ ?' },
    ]);
  });

  it('keeps every count right while many servers write and delete', async () => {
    const { storage, address, pool } = await start();
    const second = createPool({ uri: address, connectionLimit: 10 });
    const storages = [storage, mysqlStorage(mysqlDatabase(second))];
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
    const [counted] = await pool.query(
      `SELECT CAST(sum(event_count) AS SIGNED) AS events, CAST(sum(user_count) AS SIGNED) AS users
       FROM bugtrail_issues`,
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
    await second.end();
    const wrong = async (sql: string) => (await pool.query(sql))[0];
    // The space of each project is exactly that of its events.
    expect(
      await wrong(`SELECT p.id, p.event_bytes, sum(e.bytes) FROM bugtrail_projects p
        LEFT JOIN bugtrail_events e ON e.project_id = p.id GROUP BY p.id
        HAVING p.event_bytes <> coalesce(sum(e.bytes), 0)`),
    ).toEqual([]);
    expect(
      await wrong(`SELECT i.id, i.user_count FROM bugtrail_issues i WHERE i.user_count <>
        (SELECT count(*) FROM bugtrail_issue_users u WHERE u.issue_id = i.id)`),
    ).toEqual([]);
    for (const table of ['events', 'issue_users', 'issue_facets', 'status_changes']) {
      expect(
        await wrong(`SELECT issue_id FROM bugtrail_${table}
          WHERE issue_id NOT IN (SELECT id FROM bugtrail_issues)`),
      ).toEqual([]);
    }
    expect(
      await wrong(`SELECT i.id, i.status, c.to_status FROM bugtrail_issues i JOIN LATERAL (
        SELECT to_status FROM bugtrail_status_changes WHERE issue_id = i.id ORDER BY seq DESC LIMIT 1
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
    const { storage, name } = await start();
    const project = await newProject(storage);
    await Promise.all([1, 2, 3].map(() => storage.listProjects('all')));
    const admin = await createConnection(SERVER ?? '');
    const [open] = await admin.query('SELECT id FROM information_schema.processlist WHERE db = ?', [
      name,
    ]);
    for (const { id } of open as { id: number }[]) await admin.query(`KILL ${id}`);
    await admin.end();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await storage.recordEvent(occurrence(project, 'i'))).result).toBe('stored');
  });

  it('works with a new connection for each query, as in a Worker', async () => {
    const { address } = await start();
    let open = 0;
    const db = mysqlDatabase(async () => {
      open += 1;
      // A Worker may not make code from text, which mysql2 does without this option.
      const connection = await createConnection({ uri: address, disableEval: true });
      connection.once('end', () => {
        open -= 1;
      });
      return connection;
    });
    const storage = mysqlStorage(db);
    const project = await newProject(storage);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => storage.recordEvent(occurrence(project, 'i'))),
    );
    expect(results.filter(({ isNew }) => isNew)).toHaveLength(1);
    await expect(db.run('SELECT nonsense')).rejects.toThrow('nonsense');
    await expect(
      db.transaction(async (tx) => {
        await tx.run('DELETE FROM bugtrail_projects');
        throw new Error('changed my mind');
      }),
    ).rejects.toThrow('changed my mind');
    expect(await storage.listProjects('all')).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(open).toBe(0);
  });
});
