import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startLibsqlServer } from '../../storage-sqlite/test/libsql-server.js';
import { HYPERDRIVE_PLACEHOLDER, readProject } from '../src/config.js';
import { openDatabase } from '../src/database.js';
import { reasonOf } from '../src/deploy.js';
import { type Context, run } from '../src/run.js';

const ID = 'abcdef0123456789abcdef0123456789';
const PASSWORD = 'p%40ss-word';
const LOCAL = 'CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB';
const BASE = 'name = "my-errors"\nmain = "src/index.ts"\ncompatibility_date = "2026-12-01"\n';
const SERVER = `${BASE}\n[[hyperdrive]]\nbinding = "DB"\nid = "${HYPERDRIVE_PLACEHOLDER}"\n`;
const TURSO = `${BASE}\n[vars]\nBUGTRAIL_DATABASE = "turso"\n`;

let cwd: string;
let printed: string[];
const write = (file: string, text: string) => writeFileSync(join(cwd, file), text);
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'bugtrail-databases-'));
  printed = [];
  // As if the packages of each database were installed.
  const packages = fileURLToPath(new URL('../node_modules', import.meta.url));
  symlinkSync(packages, join(cwd, 'node_modules'), 'junction');
  write('package.json', '{}');
  for (const name of [
    'BUGTRAIL_DATABASE_URL',
    LOCAL,
    'BUGTRAIL_TURSO_URL',
    'BUGTRAIL_TURSO_TOKEN',
  ]) {
    vi.stubEnv(name, undefined);
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function start(overrides: Partial<Context> = {}) {
  const changes: string[] = [];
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
        if (command === 'hyperdrive list') return { code: 0, stdout: '│ id │ name │' };
        changes.push(args.join(' '));
        return { code: 0, stdout: `Created new Hyperdrive config: ${ID}` };
      },
      async deploy(secrets = {}) {
        changes.push(`deploy ${JSON.stringify(secrets)}`);
        return 'https://my-errors.me.workers.dev';
      },
    },
    openDatabase,
    fetch: async () => Response.json({ status: 'ok' }),
    wait: async () => {},
    ...overrides,
  };
  return { changes, cli: (...args: string[]) => run(args, context) };
}
/** The message of a command that fails, which must never hold the password. */
async function failure(promise: Promise<void>): Promise<string> {
  const error = await promise.then(
    () => new Error('it worked'),
    (thrown: Error) => thrown,
  );
  for (const secret of [PASSWORD, decodeURIComponent(PASSWORD)]) {
    expect(`${error.message}\n${printed.join('\n')}`).not.toContain(secret);
  }
  expect(error.constructor.name).toBe('CliError');
  return error.message;
}

describe('a Postgres or MySQL database', () => {
  it('says where the address goes, and what is wrong with it', async () => {
    write('wrangler.toml', SERVER);
    const { cli } = start();
    expect(await failure(cli('migrate', '--remote'))).toContain(
      '.env, as:\n  BUGTRAIL_DATABASE_URL=',
    );
    expect(await failure(cli('migrate'))).toContain(LOCAL);
    for (const wrong of [
      `${PASSWORD}`,
      `oracle://me:${PASSWORD}@db/x`,
      `postgres://me:${PASSWORD}@db`,
    ]) {
      write('.env', `BUGTRAIL_DATABASE_URL=${wrong}\n`);
      expect(await failure(cli('migrate', '--remote'))).toContain(
        'is not an address of a database',
      );
    }
    for (const engine of ['postgres', 'mysql']) {
      write('.env', `${LOCAL}="${engine}://me:${PASSWORD}@127.0.0.1:1/x"\n`);
      const message = await failure(cli('migrate'));
      expect(message).toMatch(
        /Could not connect to the (Postgres|MySQL) database at 127\.0\.0\.1\/x/,
      );
      expect(message).toContain('ECONNREFUSED');
    }
  });

  it('is connected through Hyperdrive, after the migrations showed that the address works', async () => {
    write('wrangler.toml', SERVER);
    write(
      '.env',
      `BUGTRAIL_DATABASE_URL=mysql://me:${PASSWORD}@db.example.com:3307/errors?ssl=x\n`,
    );
    const { changes, cli } = start({ openDatabase: async () => fake(changes) });
    await cli('deploy');
    const string = `--connection-string=mysql://me:${PASSWORD}@db.example.com:3307/errors`;
    expect(changes).toEqual([
      'migrate',
      `hyperdrive create bugtrail-my-errors ${string} --caching-disabled`,
      'deploy {}',
    ]);
    expect(readProject(cwd).database).toMatchObject({ kind: 'server', binding: 'DB', id: ID });
    expect(printed.join('\n')).toContain('your MySQL database at db.example.com/errors');

    // Again, such as with another password.
    changes.length = 0;
    await cli('deploy');
    expect(changes).toEqual([
      'migrate',
      `hyperdrive update ${ID} ${string} --caching-disabled`,
      'deploy {}',
    ]);
    expect(printed.join('\n')).not.toContain(PASSWORD);
  });

  it('keeps the password out of what Cloudflare complains about', async () => {
    write('wrangler.toml', SERVER);
    write('.env', `BUGTRAIL_DATABASE_URL=postgres://me:${PASSWORD}@db.example.com/errors\n`);
    const { changes, cli } = start({
      openDatabase: async () => fake(changes),
      wrangler: {
        ...start().cli,
        capture: async (args: string[]) =>
          args[0] === 'whoami'
            ? { code: 0, stdout: '{"accounts": [{"name": "Mine", "id": "a1"}]}' }
            : args[1] === 'list'
              ? { code: 0, stdout: '[]' }
              : { code: 1, stdout: `Cannot use ${args.join(' ')} or p@ss-word` },
        deploy: async () => undefined,
      } as Context['wrangler'],
    });
    const message = await failure(cli('deploy'));
    expect(message).toContain(
      'Could not connect Cloudflare to the database at db.example.com/errors',
    );
    expect(readProject(cwd).database).toMatchObject({ id: HYPERDRIVE_PLACEHOLDER });
  });

  it('shows only the reason of what Wrangler says', () => {
    const output = `\n \u26c5 wrangler 4.177.0\nCreating 'x'\n\u001b[31mX \u001b[41;31m[\u001b[41;97mERROR\u001b[41;31m]\u001b[0m \u001b[1mA request to the Cloudflare API (/accounts/1/hyperdrive/configs) failed.\u001b[0m\n\n  Server connection attempt failed: Timed Out [code: 2015]\n\n  If you think this is a bug, please open an issue\n\u{1fab5}  Logs were written to "C:\\x.log"\n`;
    expect(reasonOf(output)).toBe('Server connection attempt failed: Timed Out [code: 2015]');
    expect(reasonOf('something else')).toBe('something else');
  });

  it('cannot be on this computer when Cloudflare has to reach it', async () => {
    write('wrangler.toml', SERVER);
    write('.env', `BUGTRAIL_DATABASE_URL=postgres://me:${PASSWORD}@localhost/errors\n`);
    const { changes, cli } = start();
    expect(await failure(cli('deploy'))).toContain('cannot reach a database on your own computer');
    expect(changes).toEqual([]);
  });

  const fake = (changes: string[]): Awaited<ReturnType<typeof openDatabase>> => ({
    storage: { listUsers: async () => [] } as never,
    async migrate() {
      changes.push('migrate');
      return { applied: [] };
    },
    close: async () => {},
  });

  it.runIf(process.env.BUGTRAIL_TEST_POSTGRES_URL)(
    'runs every kind of command on Postgres',
    async () => {
      const { default: pg } = await import('pg');
      const server = process.env.BUGTRAIL_TEST_POSTGRES_URL ?? '';
      const admin = new pg.Pool({ connectionString: server });
      await useServer(server, (sql) => admin.query(sql), ' WITH (FORCE)');
      await admin.end();
    },
    30_000,
  );

  it.runIf(process.env.BUGTRAIL_TEST_MYSQL_URL)(
    'runs every kind of command on MySQL',
    async () => {
      const { createPool } = await import('mysql2/promise');
      const server = process.env.BUGTRAIL_TEST_MYSQL_URL ?? '';
      const admin = createPool(server);
      await useServer(server, (sql) => admin.query(sql), '');
      await admin.end();
    },
    30_000,
  );

  async function useServer(server: string, query: (sql: string) => Promise<unknown>, drop: string) {
    const name = `bugtrail_cli_${crypto.randomUUID().slice(0, 8)}`;
    await query(`CREATE DATABASE ${name}`);
    const address = new URL(server);
    address.pathname = `/${name}`;
    write('wrangler.toml', SERVER);
    write('.env', `${LOCAL}=${address.href}\nBUGTRAIL_DATABASE_URL=${address.href}\n`);
    try {
      await useEveryCommand();
    } finally {
      await query(`DROP DATABASE ${name}${drop}`);
    }
  }
});

/** One command of each kind, as a person would use them. */
async function useEveryCommand(...flags: string[]) {
  const { cli } = start();
  await expect(cli('issues', ...flags)).rejects.toThrow('The database is not up to date');
  await cli('migrate', ...flags);
  expect(printed.at(-1)).toContain('Applied 0001_init.sql');
  await cli('migrate', ...flags);
  expect(printed.at(-1)).toBe('The database is up to date.');
  await cli('project', 'create', "Zoë's shop?", '--json', ...flags);
  const { project } = JSON.parse(printed.at(-1) ?? '');
  await cli('project', 'list', ...flags);
  expect(printed.at(-1)).toBe(`${project.id}  Zoë's shop?`);
  await cli('key', 'create', '--type', 'agent', '--expires', '30', ...flags);
  await cli('key', 'list', ...flags);
  expect(printed.at(-1)?.split('\n')).toHaveLength(3);
  await cli('user', 'invite', 'me@example.com', '--owner', ...flags);
  expect(printed.at(-1)).toContain('/#/invite/');
  await cli('user', 'list', ...flags);
  expect(printed.at(-1)).toContain('(owner, invited)');
  await cli('issues', ...flags);
  expect(printed.at(-1)).toContain('No issues');
}

describe('a Turso database', () => {
  it('runs every kind of command on the one of this computer', async () => {
    const server = await startLibsqlServer('made-up');
    write('wrangler.toml', TURSO);
    write('.dev.vars', `BUGTRAIL_TURSO_URL=${server.url}\nBUGTRAIL_TURSO_TOKEN=made-up\n`);
    // The real one must stay untouched.
    write('.env', 'BUGTRAIL_TURSO_URL=libsql://real.example.com\n');
    try {
      await useEveryCommand();
    } finally {
      server.close();
    }
  });

  it('and with --remote on the one in .env, whose secrets go along with the deployment', async () => {
    const server = await startLibsqlServer('made-up');
    write('wrangler.toml', TURSO);
    write('.env', `BUGTRAIL_TURSO_URL=${server.url}\nBUGTRAIL_TURSO_TOKEN=made-up\n`);
    try {
      await useEveryCommand('--remote');
      const { changes, cli } = start();
      await cli('deploy', '--yes');
      const secrets = { BUGTRAIL_TURSO_URL: server.url, BUGTRAIL_TURSO_TOKEN: 'made-up' };
      expect(changes).toEqual([`deploy ${JSON.stringify(secrets)}`]);
      expect(printed.join('\n')).not.toContain('made-up');

      write('.env', `BUGTRAIL_TURSO_URL=${server.url}\nBUGTRAIL_TURSO_TOKEN=${PASSWORD}\n`);
      expect(await failure(cli('issues', '--remote'))).toContain('refused the token');
    } finally {
      server.close();
    }
  });

  it('says what is missing', async () => {
    write('wrangler.toml', TURSO);
    const { changes, cli } = start();
    expect(await failure(cli('deploy'))).toContain('BUGTRAIL_TURSO_URL=libsql://');
    expect(changes).toEqual([]);
    write('.dev.vars', 'BUGTRAIL_TURSO_URL=http://127.0.0.1:1\n');
    expect(await failure(cli('migrate'))).toContain('turso dev --db-file');
    expect(existsSync(join(cwd, '.wrangler'))).toBe(false);
    expect(readFileSync(join(cwd, 'wrangler.toml'), 'utf8')).toBe(TURSO);
  });
});

describe('on a server of your own', () => {
  beforeEach(() => {
    write(
      '.env',
      'BUGTRAIL_DATABASE_URL=sqlite:main.db\nBUGTRAIL_DATABASE_URL_FAR=sqlite:far.db\n',
    );
    vi.stubEnv('BUGTRAIL_URL', undefined);
    vi.stubEnv('PORT', undefined);
  });
  const here = () => {
    const { cli } = start();
    // SQLite files are relative to the folder that the server runs in.
    const before = process.cwd();
    return async (...args: string[]) => {
      process.chdir(cwd);
      try {
        await cli(...args);
      } finally {
        process.chdir(before);
      }
      return printed.at(-1) ?? '';
    };
  };

  it('needs no wrangler.toml, and no --remote', async () => {
    const bugtrail = here();
    await expect(bugtrail('project', 'list')).rejects.toThrow('Run "bugtrail migrate" first');
    await bugtrail('migrate');
    expect(printed.join('\n')).toContain('0001_init.sql');
    expect(await bugtrail('database', 'list')).toContain('far  SQLite');
    const made = JSON.parse(await bugtrail('project', 'create', 'Shop', '--in', 'far', '--json'));
    expect(made.url).toBe('http://localhost:8080');
    expect(await bugtrail('issues', made.project.id, '--remote')).toContain('No issues in "Shop"');
    vi.stubEnv('BUGTRAIL_URL', 'https://errors.example.com/');
    expect(await bugtrail('user', 'invite', 'me@example.com', '--owner')).toContain(
      '  https://errors.example.com/#/invite/',
    );
  });

  it('says what belongs to Cloudflare, and how to do it here', async () => {
    const bugtrail = here();
    await expect(bugtrail('deploy')).rejects.toThrow('"deploy" is for Cloudflare');
    expect(await bugtrail('secret')).toMatch(/BUGTRAIL_SECRET=[0-9a-f]{64}\n/);
    expect(await bugtrail('database', 'add', 'shop')).toContain('BUGTRAIL_DATABASE_URL_SHOP=');
    write('.env', 'BUGTRAIL_DATABASE_URL=postgres://me:secret@127.0.0.1:1/x');
    await expect(bugtrail('project', 'list')).rejects.toThrow(
      /^Could not connect to the Postgres database at 127.0.0.1\/x/,
    );
  });
});
