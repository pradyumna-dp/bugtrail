import { createClient } from '@libsql/client/web';
import { runStorageAdapterTests } from 'bugtrail-testkit';
import { afterAll, describe, expect, it } from 'vitest';
import type { SqliteDatabase } from '../src/database.js';
import { migrate, sqliteStorage } from '../src/index.js';
import { tursoDatabase } from '../src/turso.js';
import { startLibsqlServer } from './libsql-server.js';
import { runMigrationTests } from './migration-tests.js';

const TOKEN = 'made-up-token';
/** A real libSQL server with an empty database, in CI. */
const REAL_URL = process.env.BUGTRAIL_TEST_LIBSQL_URL;

const servers: { close(): void }[] = [];
afterAll(() => {
  for (const server of servers) server.close();
});
async function start() {
  const server = await startLibsqlServer(TOKEN);
  servers.push(server);
  return server;
}
const connect = async () => tursoDatabase({ url: (await start()).url, authToken: TOKEN });

runStorageAdapterTests({
  name: 'libSQL over HTTP',
  async createStorage() {
    const db = REAL_URL ? tursoDatabase({ url: REAL_URL }) : await connect();
    await migrate(db);
    return sqliteStorage(db);
  },
});

runMigrationTests({ old: await connect(), db: await connect() });

/** What a batch has to do, whichever client sends it. */
async function checkBatches(db: SqliteDatabase) {
  await db.prepare('CREATE TABLE batches (id INTEGER PRIMARY KEY, n REAL, t TEXT)').run();
  const insert = (id: number) =>
    db.prepare('INSERT INTO batches VALUES (?, ?, ?)').bind(id, 1.5, null);
  await expect(db.batch([insert(1), insert(2), insert(1)])).rejects.toThrow('UNIQUE');
  expect((await db.prepare('SELECT * FROM batches').all()).results).toEqual([]);
  const [one, rows] = await db.batch([
    insert(9_007_199_254_740_991),
    db.prepare('SELECT * FROM batches'),
  ]);
  expect(one?.meta.changes).toBe(1);
  expect(rows?.results).toEqual([{ id: 9_007_199_254_740_991, n: 1.5, t: null }]);
  await db.prepare('DROP TABLE batches').run();
}

describe('tursoDatabase', () => {
  it('undoes a whole batch when one statement fails', async () => {
    await checkBatches(await connect());
  });

  it.runIf(REAL_URL)('does the same on a real server, which also tells its size', async () => {
    const db = tursoDatabase({ url: REAL_URL ?? '' });
    await checkBatches(db);
    expect(await db.size?.()).toBeGreaterThan(0);
  });

  it("is tested with a stand-in that Turso's own client understands too", async () => {
    const { url } = await start();
    const client = createClient({ url, authToken: TOKEN, intMode: 'number' });
    await client.execute('CREATE TABLE t (id INTEGER PRIMARY KEY)');
    const insert = (id: number) => ({ sql: 'INSERT INTO t VALUES (?)', args: [id] });
    await expect(client.batch([insert(1), insert(1)], 'write')).rejects.toThrow('UNIQUE');
    const [first] = await client.batch([insert(1), insert(2)], 'write');
    expect(first?.rowsAffected).toBe(1);
    const { rows } = await client.execute('SELECT id FROM t ORDER BY id');
    expect(rows.map(({ id }) => id)).toEqual([1, 2]);
    // And what one client wrote, the other reads.
    const db = tursoDatabase({ url, authToken: TOKEN });
    expect(await db.prepare('SELECT count(*) AS n FROM t').first()).toEqual({ n: 2 });
  });

  it('sends the same transaction as that client', async () => {
    const { url, requests } = await start();
    const sent = async (run: () => Promise<unknown>) => {
      requests.length = 0;
      await run();
      const { batch } = requests
        .flatMap(({ body }) => JSON.parse(body).requests)
        .find(({ type }) => type === 'batch');
      // That client sends the text of each statement separately.
      return (batch.steps as { condition?: object; stmt: { sql?: string } }[]).map(
        ({ condition, stmt }, i, { length }) => ({
          condition,
          sql: i === 0 || i >= length - 2 ? stmt.sql : 'own',
        }),
      );
    };
    const db = tursoDatabase({ url, authToken: TOKEN });
    const ours = await sent(() => db.batch([db.prepare('SELECT 1'), db.prepare('SELECT 2')]));
    const client = createClient({ url, authToken: TOKEN });
    const theirs = await sent(() => client.batch(['SELECT 1', 'SELECT 2'], 'write'));
    expect(ours).toEqual(theirs);
  });

  it('says what went wrong, without the token', async () => {
    const { url } = await start();
    const db = tursoDatabase({ url, authToken: 'secret-and-wrong' });
    const error = await db
      .prepare('SELECT 1')
      .run()
      .catch((thrown: Error) => thrown);
    expect(String(error)).toContain('refused the token (401)');
    expect(String(error)).not.toContain('secret-and-wrong');
    const busy = tursoDatabase({
      url: 'libsql://shop-me.turso.io',
      fetch: async () => new Response('<h1>Busy</h1>', { status: 503 }),
    });
    await expect(busy.prepare('SELECT 1').run()).rejects.toThrow('answered 503: <h1>Busy</h1>');
  });

  it('sends the token over https only', async () => {
    const seen: string[] = [];
    const db = tursoDatabase({
      url: 'libsql://shop-me.turso.io',
      fetch: async (url) => {
        seen.push(String(url));
        return new Response('', { status: 500 });
      },
    });
    await db
      .prepare('SELECT 1')
      .run()
      .catch(() => {});
    expect(seen).toEqual(['https://shop-me.turso.io/v2/pipeline']);
    for (const url of ['http://db.example.com', 'http://localhost.example.com', 'file:x.db']) {
      expect(() => tursoDatabase({ url })).toThrow('must start with libsql://');
    }
  });
});
