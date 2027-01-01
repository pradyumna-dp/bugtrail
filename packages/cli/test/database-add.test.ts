import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKey, createProject } from 'bugtrail-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { create } from '../../create-bugtrail/src/create.js';
import { startLibsqlServer } from '../../storage-sqlite/test/libsql-server.js';
import { readProject, writeDatabaseId } from '../src/config.js';
import { openDatabase } from '../src/database.js';
import { type Context, run } from '../src/run.js';

let cwd: string;
let folder: string;
let printed: string[];
const read = (file: string) => readFileSync(join(cwd, file), 'utf8');
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'bugtrail-add-'));
  create(['my-errors'], folder);
  cwd = join(folder, 'my-errors');
  printed = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function start(changes: string[] = [], health: object = { status: 'ok' }) {
  const ids = ['1', '2', '3'].map((digit) => digit.repeat(32));
  const context: Context = {
    cwd,
    terminal: { print: (text) => void printed.push(text), confirm: async () => true },
    wrangler: {
      async capture(args) {
        const command = args.slice(0, 2).join(' ');
        if (args[0] === 'whoami') {
          return { code: 0, stdout: '{"accounts": [{"name": "Mine", "id": "a1"}]}' };
        }
        if (command === 'secret list') return { code: 0, stdout: '[{"name": "BUGTRAIL_SECRET"}]' };
        if (command === 'hyperdrive list') return { code: 0, stdout: '' };
        if (command === 'd1 list') {
          const made = changes.filter((change) => change.startsWith('d1 create '));
          const uuid = (i: number) => `${i + 1}1111111-2222-3333-4444-555555555555`;
          const list = made.map((change, i) => ({ name: change.slice(10), uuid: uuid(i) }));
          return { code: 0, stdout: JSON.stringify(list) };
        }
        changes.push(args.filter((arg) => !arg.startsWith('--')).join(' '));
        return { code: 0, stdout: `id: ${ids.shift()}` };
      },
      async deploy(secrets = {}) {
        changes.push(`deploy ${Object.keys(secrets).join()}`);
        return 'https://my-errors.me.workers.dev';
      },
    },
    openDatabase,
    fetch: async () => Response.json(health),
    wait: async () => {},
  };
  return { context, cli: (...args: string[]) => run(args, context) };
}

describe('database add', () => {
  it('writes the connection, the settings and a place for the address', async () => {
    const { cli } = start();
    await cli('database', 'add', 'shop', '--database', 'postgres', '--size', '2.5');
    await cli('database', 'add', 'blog', '--database', 'd1');
    await cli('database', 'add', 'big_app', '--database', 'turso');
    await cli('database', 'add', 'old', '--database', 'mysql');
    expect(printed[0]).toContain('npm install bugtrail-storage-postgres pg');
    expect(printed[0]).toContain('npm install --save-dev @types/pg');
    expect(printed[0]).toContain('project create "My app" --in shop');

    const config = read('bugtrail.config.ts');
    expect(config.match(/^ {2}databases: \{$/gm)).toHaveLength(1);
    for (const line of [
      "import { Client } from 'pg';",
      '  DB_SHOP: Hyperdrive;',
      '      maxDatabaseBytes: 2_500_000_000,',
      '      storage: d1Storage(env.DB_BLOG),',
      '        url: env.BUGTRAIL_TURSO_URL_BIG_APP,',
      '/// <reference types="node" />',
    ]) {
      expect(config).toContain(line);
    }
    // The main database is as it was.
    expect(config).toContain('\n  storage: d1Storage(env.DB),\n');
    expect(read('wrangler.toml').match(/nodejs_compat/g)).toHaveLength(1);
    expect(read('.env')).toMatch(/^BUGTRAIL_DATABASE_URL_SHOP=$/m);
    expect(read('.env')).toMatch(/^BUGTRAIL_TURSO_TOKEN_BIG_APP=$/m);

    const { database, others } = readProject(cwd);
    expect(database).toMatchObject({ kind: 'd1', binding: 'DB' });
    expect(Object.fromEntries([...others].map(([name, { kind }]) => [name, kind]))).toEqual({
      shop: 'server',
      blog: 'd1',
      big_app: 'turso',
      old: 'server',
    });
    await cli('database', 'list');
    expect(printed.at(-1)).toContain('(main)  Cloudflare D1\n');
  });

  it('leaves settings alone that it does not understand, and shows what to add', async () => {
    writeFileSync(join(cwd, 'bugtrail.config.ts'), 'export default make();\n');
    await start().cli('database', 'add', 'shop', '--database', 'turso');
    expect(read('bugtrail.config.ts')).toBe('export default make();\n');
    expect(printed[0]).toContain('Add this to the settings of Bugtrail in bugtrail.config.ts');
    expect(printed[0]).toContain('  databases: {\n    shop: {');
  });

  it.each([
    [['add', 'Shop', '--database', 'd1'], 'lowercase'],
    [['add', 'main', '--database', 'd1'], 'not "main"'],
    [['add', 'shop'], 'Say which kind'],
    [['add', 'shop', '--database', 'd1', '--size', 'x'], 'number of GB'],
  ])('refuses %j', async (args, message) => {
    const before = [read('wrangler.toml'), read('bugtrail.config.ts')];
    await expect(start().cli('database', ...args)).rejects.toThrow(message);
    expect([read('wrangler.toml'), read('bugtrail.config.ts')]).toEqual(before);
  });
});

it('writes each ID below its own binding', async () => {
  const { cli } = start();
  await cli('database', 'add', 'shop', '--database', 'd1');
  const project = readProject(cwd);
  writeDatabaseId(project, 'DB_SHOP', 'aaaaaaaa-0000-0000-0000-000000000000');
  expect(readProject(cwd).others.get('shop')).toMatchObject({ id: expect.stringMatching(/^aaaa/) });
  expect(readProject(cwd).database).toMatchObject({ id: expect.stringMatching(/^0000/) });
  // Taken already, so it must not write over the one of another database.
  expect(() => writeDatabaseId(project, 'DB_SHOP', 'b')).toThrow('Could not write');
  writeDatabaseId(project, 'DB', 'cccccccc-0000-0000-0000-000000000000');
  expect(readProject(cwd).database).toMatchObject({ id: expect.stringMatching(/^cccc/) });
});

it('deploys every database: created, migrated, and then given to the Worker', async () => {
  const servers = [await startLibsqlServer('a'), await startLibsqlServer('b')];
  const changes: string[] = [];
  const { context, cli } = start(changes, { status: 'ok', unavailableDatabases: 1 });
  await cli('database', 'add', 'shop', '--database', 'postgres');
  await cli('database', 'add', 'blog', '--database', 'd1');
  await cli('database', 'add', 'far', '--database', 'turso');
  const env = [
    'BUGTRAIL_DATABASE_URL_SHOP=postgres://me:pw@db.example.com/shop',
    `BUGTRAIL_TURSO_URL_FAR=${servers[0]?.url}`,
    'BUGTRAIL_TURSO_TOKEN_FAR=a',
  ];
  writeFileSync(join(cwd, '.env'), env.join('\n'));
  // The databases on Cloudflare are played by one on this computer.
  context.openDatabase = async (project, remote) => {
    const { database } = project;
    changes.push(`migrate ${'binding' in database ? database.binding : database.suffix}`);
    return database.kind === 'turso'
      ? openDatabase(project, remote)
      : openDatabase({ ...project, database: { kind: 'turso', suffix: '_PLAYED' } }, false);
  };
  writeFileSync(
    join(cwd, '.dev.vars'),
    `BUGTRAIL_TURSO_URL_PLAYED=${servers[1]?.url}\nBUGTRAIL_TURSO_TOKEN_PLAYED=b\n`,
  );
  try {
    await cli('deploy', '--yes');
  } finally {
    for (const server of servers) server.close();
  }
  expect(changes).toEqual([
    'd1 create my-errors',
    'd1 create my-errors-blog',
    'migrate DB',
    'migrate DB_BLOG',
    'migrate DB_SHOP',
    'migrate _FAR',
    'hyperdrive create bugtrail-my-errors-shop',
    'deploy BUGTRAIL_TURSO_URL_FAR,BUGTRAIL_TURSO_TOKEN_FAR',
  ]);
  const text = printed.join('\n');
  expect(text).toContain('migrations to all 4 databases');
  expect(text).toContain('far: Applied 0001_init.sql');
  expect(text).toContain('1 of its databases did not answer');
  expect(text).not.toContain('pw');
  const { database, others } = readProject(cwd);
  expect(database).toMatchObject({ id: '11111111-2222-3333-4444-555555555555' });
  expect(others.get('blog')).toMatchObject({ id: '21111111-2222-3333-4444-555555555555' });
  expect(others.get('shop')).toMatchObject({ id: '3'.repeat(32) });
});

it('keeps two D1 databases apart on this computer, before they have an ID', async () => {
  const { cli } = start();
  await cli('database', 'add', 'blog', '--database', 'd1');
  await cli('migrate');
  expect(printed.at(-1)).toContain('blog: Applied 0001_init.sql');
  await cli('project', 'create', 'Blog', '--in', 'blog');
  expect(printed.at(-1)).toContain('Created "Blog"');
}, 60_000);

it('works on projects in every database, and when one of them is away', async () => {
  const server = await startLibsqlServer('a');
  const { cli, context } = start();
  await cli('database', 'add', 'far', '--database', 'turso');
  writeFileSync(
    join(cwd, '.dev.vars'),
    `BUGTRAIL_TURSO_URL_FAR=${server.url}\nBUGTRAIL_TURSO_TOKEN_FAR=a\n`,
  );
  await cli('migrate');
  expect(printed.at(-1)).toContain('far: Applied 0001_init.sql');
  await expect(cli('project', 'create', 'X', '--in', 'nowhere')).rejects.toThrow('names are: far');
  await cli('project', 'create', 'Near');
  await cli('project', 'create', 'Far', '--in', 'far', '--json');
  const { project } = JSON.parse(printed.at(-1) ?? '');
  expect(project.database).toBe('far');
  await cli('issues', project.id);
  expect(printed.at(-1)).toContain('No issues in "Far"');
  const at = ['--project', project.id];
  mkdirSync(join(cwd, 'dist'));
  writeFileSync(join(cwd, 'dist', 'app.js'), 'x();');
  const map = { version: 3, sources: ['../a.ts'], names: [], mappings: 'AAAA' };
  writeFileSync(join(cwd, 'dist', 'app.js.map'), JSON.stringify(map));
  await cli('sourcemaps', 'upload', 'dist', '--release', '1.0.0', ...at);
  await cli('sourcemaps', 'list', ...at);
  expect(printed.at(-1)).toBe('1.0.0  1 file, 1 KB');
  await cli('sourcemaps', 'delete', '1.0.0', ...at);
  await cli('key', 'create', '--type', 'read', ...at);
  expect(printed.at(-1)).toContain('"Far"');

  server.close();
  await cli('project', 'list');
  expect(printed.at(-1)).toContain('Far');
  await expect(cli('issues', project.id)).rejects.toThrow(
    /^The database "far" had a problem: Could not connect to the database/,
  );
  // What is only in the main one goes on as before.
  const { storage, close } = await openDatabase(readProject(cwd), false);
  const other = await createProject(storage, { name: 'Other' });
  await createKey(storage, { type: 'read', name: 'r', projectIds: [other.id] });
  await close();
  await cli('key', 'list');
  expect(context.cwd).toBe(cwd);
}, 120_000);
