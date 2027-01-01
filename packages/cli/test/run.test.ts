import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { d1Storage } from 'bugtrail-storage-d1';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLACEHOLDER_ID, readProject } from '../src/config.js';
import { type OpenDatabase, openDatabase } from '../src/database.js';
import { type Context, run } from '../src/run.js';
import { deployedUrl, type WranglerResult } from '../src/wrangler.js';

const REAL_ID = '11111111-2222-3333-4444-555555555555';
const TOML = `name = "my-errors"
main = "src/index.ts"
compatibility_date = "2026-12-01"

[[d1_databases]]
binding = "DB"
database_name = "my-errors"
database_id = "${PLACEHOLDER_ID}"
`;
const QUEUES = `
[[queues.producers]]
binding = "EVENTS"
queue = "my-errors-events"

[[queues.consumers]]
queue = "my-errors-events"
dead_letter_queue = "my-errors-events-dead"
`;

let cwd: string;
let printed: string[];
let connection: Promise<OpenDatabase> | undefined;
const confirm = vi.fn<Context['terminal']['confirm']>();

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'bugtrail-cli-'));
  writeFileSync(join(cwd, 'wrangler.toml'), TOML);
  printed = [];
  connection = undefined;
  confirm.mockReset().mockResolvedValue(true);
});
afterEach(async () => {
  await (await connection)?.close();
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The real local database. It is slow to start, so one test's commands share a connection. */
const openLocal: Context['openDatabase'] = async (project, remote) => {
  if (remote) return openDatabase(project, remote);
  connection ??= openDatabase(project, false);
  return { db: (await connection).db, close: async () => {} };
};

/** Stands in for Cloudflare, and notes everything that would change it. */
function cloudflare(
  options: {
    accounts?: object[];
    databases?: string[];
    loggedIn?: boolean;
    isDeployed?: boolean;
  } = {},
) {
  const { accounts = [{ name: 'Mine', id: 'a1' }], databases = [], loggedIn = true } = options;
  const queues: string[] = [];
  const secrets: string[] = [];
  const changes: string[] = [];
  const ok = (value: unknown = ''): WranglerResult => ({ code: 0, stdout: JSON.stringify(value) });
  const wrangler: Context['wrangler'] = {
    async capture(args, input) {
      const [group, action, name = ''] = args;
      if (group === 'whoami') return loggedIn ? ok({ accounts }) : { code: 1, stdout: '{}' };
      const command = `${group} ${action}`;
      if (command === 'd1 list') return ok(databases.map((d) => ({ name: d, uuid: REAL_ID })));
      if (command === 'secret list') {
        // Only a Worker that was deployed has a list.
        return changes.includes('deploy') || options.isDeployed
          ? ok(secrets.map((secret) => ({ name: secret, type: 'secret_text' })))
          : { code: 1, stdout: 'not found' };
      }
      if (command === 'secret put') {
        expect(input).toMatch(/^[\w-]{43}$/);
        secrets.push(name);
      }
      if (command === 'queues info') return queues.includes(name) ? ok() : { code: 1, stdout: '' };
      changes.push(args.join(' '));
      if (command === 'd1 create') databases.push(name);
      if (command === 'queues create') queues.push(name);
      return ok();
    },
    async deploy() {
      changes.push('deploy');
      return 'https://my-errors.me.workers.dev';
    },
  };
  return { wrangler, changes };
}

function start(overrides: Partial<Context> = {}) {
  const context: Context = {
    cwd,
    terminal: { print: (text) => void printed.push(text), confirm },
    wrangler: cloudflare().wrangler,
    openDatabase: openLocal,
    fetch: async () => Response.json({ status: 'ok' }),
    wait: async () => {},
    ...overrides,
  };
  return (...args: string[]) => run(args, context);
}
const lastJson = <T>() => JSON.parse(printed.at(-1) ?? '') as T;

it('uploads, lists and deletes source maps', async () => {
  const cli = start();
  await cli('migrate');
  await cli('project', 'create', 'Shop');
  const dist = join(cwd, 'dist');
  mkdirSync(dist);
  writeFileSync(join(dist, 'app.js'), 'x();');
  await expect(cli('sourcemaps', 'upload', 'dist', '--release', '1')).rejects.toThrow('no usable');
  const map = { version: 3, sources: ['../a.ts'], names: [], mappings: 'AAAA' };
  writeFileSync(join(dist, 'app.js.map'), JSON.stringify(map));
  await expect(cli('sourcemaps', 'upload', 'dist')).rejects.toThrow('--release');

  await cli('sourcemaps', 'upload', 'dist', '--release', '1.0.0');
  await cli('sourcemaps', 'upload', 'dist', '--release', '1.0.0', '--json');
  expect(lastJson()).toMatchObject({ release: '1.0.0', files: ['app.js'], skipped: [] });
  await cli('sourcemaps', 'list');
  expect(printed.at(-1)).toBe('1.0.0  1 file, 1 KB');
  await cli('sourcemaps', 'delete', '1.0.0');
  await expect(cli('sourcemaps', 'delete', '1.0.0')).rejects.toThrow('no source maps');
  await cli('sourcemaps', 'list');
  expect(printed.at(-1)).toContain('No source maps yet');
});

describe('the key for alerts', () => {
  it('is created once on Cloudflare, and never replaced', async () => {
    const { wrangler, changes } = cloudflare({ isDeployed: true });
    const bugtrail = start({ wrangler });
    await bugtrail('secret', '--remote');
    expect(printed.at(-1)).toContain('Created the secret BUGTRAIL_SECRET');
    await bugtrail('secret', '--remote');
    expect(printed.at(-1)).toContain('is there already');
    expect(changes).toEqual(['secret put BUGTRAIL_SECRET']);
  });

  it('is left alone when Cloudflare does not say whether it is there', async () => {
    const { wrangler, changes } = cloudflare();
    await start({ wrangler })('secret', '--remote');
    expect(printed.at(-1)).toContain('Could not check');
    expect(changes).toEqual([]);
  });

  it('is kept in a file for local use', async () => {
    writeFileSync(join(cwd, '.dev.vars'), 'OTHER=1');
    const bugtrail = start();
    await bugtrail('secret');
    const saved = readFileSync(join(cwd, '.dev.vars'), 'utf8');
    expect(saved).toMatch(/^OTHER=1\nBUGTRAIL_SECRET=[\w-]{43}\n$/);
    expect(printed.join()).not.toContain(saved.split('BUGTRAIL_SECRET=')[1]?.trim());
    await bugtrail('secret');
    expect(readFileSync(join(cwd, '.dev.vars'), 'utf8')).toBe(saved);
  });
});

describe('deploy', () => {
  /** The remote database, played by a local one. */
  const remote = (changes: string[]): Context['openDatabase'] => {
    return (project, isRemote) => {
      expect(isRemote).toBe(true);
      expect(project.database.id).toBe(REAL_ID);
      changes.push('open database');
      return openLocal(project, false);
    };
  };

  it('creates what is missing, migrates, and only then deploys', async () => {
    writeFileSync(join(cwd, 'wrangler.toml'), TOML + QUEUES);
    const { wrangler, changes } = cloudflare();
    await start({ wrangler, openDatabase: remote(changes) })('deploy');
    expect(changes).toEqual([
      'd1 create my-errors',
      'queues create my-errors-events',
      'queues create my-errors-events-dead',
      'open database',
      'deploy',
      'secret put BUGTRAIL_SECRET',
    ]);
    expect(readProject(cwd).database.id).toBe(REAL_ID);
    expect(JSON.parse(readFileSync(join(cwd, 'bugtrail.json'), 'utf8'))).toEqual({
      url: 'https://my-errors.me.workers.dev',
    });
    expect(printed.join('\n')).toContain('On the Cloudflare account Mine');
    expect(printed.at(-1)).toContain('bugtrail user invite');

    // An upgrade finds everything in place.
    changes.length = 0;
    await start({ wrangler, openDatabase: remote(changes) })('deploy', '--yes');
    expect(changes).toEqual(['open database', 'deploy']);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('leaves a Worker alone that Bugtrail is only a part of', async () => {
    writeFileSync(
      join(cwd, 'wrangler.toml'),
      `${TOML}\n[[d1_databases]]\nbinding = "BUGTRAIL_DB"\ndatabase_name = "shop-bugtrail"\ndatabase_id = "${PLACEHOLDER_ID}"\n`,
    );
    const address = '{"url": "https://shop.example.com/bugtrail"}';
    writeFileSync(join(cwd, 'bugtrail.json'), address);
    const { wrangler, changes } = cloudflare();
    await expect(start({ wrangler })('deploy', '--yes')).rejects.toThrow('migrate --remote');
    expect(changes).toEqual([]);
    expect(readFileSync(join(cwd, 'bugtrail.json'), 'utf8')).toBe(address);
    await expect(start()('issues', '--remote')).rejects.toThrow('d1 create shop-bugtrail');
  });

  it('uses a database that a failed attempt left behind', async () => {
    const { wrangler, changes } = cloudflare({ databases: ['my-errors'] });
    await start({ wrangler, openDatabase: remote(changes) })('deploy', '--yes');
    expect(changes).toEqual(['open database', 'deploy', 'secret put BUGTRAIL_SECRET']);
    expect(printed.join('\n')).toContain('use the existing D1 database "my-errors"');
  });

  it.each([
    ['the answer is no', false, 'Nothing was changed'],
    ['nobody can answer', null, 'Pass --yes'],
  ])('changes nothing when %s', async (_, answer, message) => {
    confirm.mockResolvedValue(answer);
    const { wrangler, changes } = cloudflare();
    await expect(start({ wrangler })('deploy')).rejects.toThrow(message);
    expect(changes).toEqual([]);
    expect(readProject(cwd).database.id).toBe(PLACEHOLDER_ID);
  });

  it('explains a missing login, and an unclear account', async () => {
    const out = cloudflare({ loggedIn: false }).wrangler;
    await expect(start({ wrangler: out })('deploy')).rejects.toThrow('wrangler login');
    const accounts = [
      { name: 'Mine', id: 'a1' },
      { name: 'Work', id: 'b2' },
    ];
    const { wrangler } = cloudflare({ accounts });
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', undefined);
    await expect(start({ wrangler })('deploy')).rejects.toThrow('account_id = "b2" # Work');
    vi.unstubAllEnvs();
  });

  describe('the health check', () => {
    const placeholder = () => new Response('<!DOCTYPE html>', { status: 404 });
    const deployWith = (fetch: () => Promise<Response>) => {
      const { wrangler, changes } = cloudflare();
      return start({ wrangler, openDatabase: remote(changes), fetch })('deploy', '--yes');
    };

    it("waits while Cloudflare's placeholder page answers", async () => {
      const fetch = vi.fn(async () => Response.json({ status: 'ok' }));
      for (let i = 0; i < 20; i++) fetch.mockImplementationOnce(async () => placeholder());
      fetch.mockRejectedValueOnce(new TypeError('fetch failed'));
      await deployWith(fetch);
      expect(fetch).toHaveBeenCalledTimes(22);
      expect(printed.join('\n')).toContain('Bugtrail is running at');
    });

    it('fails at once when Bugtrail itself reports a problem', async () => {
      const fetch = vi.fn(async () =>
        Response.json({ error: { code: 'schema_outdated' } }, { status: 503 }),
      );
      await expect(deployWith(fetch)).rejects.toThrow('schema_outdated');
      expect(fetch).toHaveBeenCalledOnce();
    });

    it('says what to do when the address never answers', async () => {
      await expect(deployWith(async () => placeholder())).rejects.toThrow('in a few minutes');
    });
  });

  it('reads the address from the file wrangler writes', () => {
    const line = (value: object) => JSON.stringify(value);
    const targets = ['*.example.com/*', 'https://my-errors.me.workers.dev'];
    const output = [line({ type: 'wrangler-session' }), line({ type: 'deploy', targets }), ''];
    expect(deployedUrl(output.join('\n'))).toBe('https://my-errors.me.workers.dev');
    expect(deployedUrl('')).toBeUndefined();
  });
});

describe('projects and keys', () => {
  it('prints nothing of its own about local secrets, which would break --json', async () => {
    writeFileSync(join(cwd, '.dev.vars'), 'BUGTRAIL_SECRET=x\n');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await start()('migrate');
      expect([...log.mock.calls, ...write.mock.calls].join('\n')).not.toContain('.dev.vars');
    } finally {
      log.mockRestore();
      write.mockRestore();
    }
  });

  it('asks for a migration first', async () => {
    await expect(start()('project', 'list')).rejects.toThrow('Run "bugtrail migrate"');
  });

  it('creates, lists and revokes', async () => {
    const bugtrail = start();
    await bugtrail('migrate');
    await bugtrail('project', 'create', 'My shop', '--origin', 'https://shop.example.com');
    const text = printed.at(-1) ?? '';
    expect(text).toMatch(/bt_ingest_\S+/);
    expect(text).toMatch(/bt_read_\S+/);
    expect(text).toContain("url: 'http://localhost:8787'");

    await bugtrail('project', 'list', '--json');
    const [project] = lastJson<{ id: string; name: string }[]>();
    expect(project?.name).toBe('My shop');

    await bugtrail('key', 'create', '--project', project?.id ?? '', '--name', 'android');
    await bugtrail('key', 'list', '--json');
    const keys = lastJson<{ id: string; name: string; allowedOrigins: string[] | null }[]>();
    expect(keys.map((key) => key.name).sort()).toEqual(['android', 'read', 'web']);
    expect(keys.find((key) => key.name === 'web')?.allowedOrigins).toEqual([
      'https://shop.example.com',
    ]);
    expect(printed.at(-1)).not.toContain('hash');

    const id = keys.find((key) => key.name === 'android')?.id ?? '';
    confirm.mockResolvedValueOnce(false);
    await expect(bugtrail('key', 'revoke', id)).rejects.toThrow('still works');
    await bugtrail('key', 'revoke', id);
    await bugtrail('key', 'list');
    expect(printed.at(-1)?.match(/\(revoked\)/g)).toHaveLength(1);
    await expect(bugtrail('key', 'revoke', id)).rejects.toThrow('revoked before');
  });

  it('limits an ingest key to an Android app', async () => {
    const bugtrail = start();
    await bugtrail('migrate');
    await bugtrail('project', 'create', 'App', '--android-app', 'com.example.shop');
    const wrong = bugtrail('project', 'create', 'X', '--android-app', 'shop');
    await expect(wrong).rejects.toThrow('not a package name');
    await bugtrail('key', 'list');
    expect(printed.at(-1)).toContain('for com.example.shop');
  });

  it('creates a key that stops working after some days', async () => {
    const bugtrail = start();
    await bugtrail('migrate');
    await bugtrail('project', 'create', 'App');
    await expect(bugtrail('key', 'create', '--expires', '0')).rejects.toThrow('number of days');
    await bugtrail('key', 'create', '--type', 'read', '--expires', '30');
    const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    expect(printed.at(-1)).toContain(`It stops working on ${day}.`);
    await bugtrail('key', 'list');
    expect(printed.at(-1)).toContain(`(expires on ${day})`);
  });

  it('uploads an R8 mapping next to the source maps', async () => {
    const bugtrail = start();
    await bugtrail('migrate');
    await bugtrail('project', 'create', 'App');
    const mapping = join(cwd, 'mapping.txt');
    writeFileSync(mapping, 'com.example.Cart -> a.a:\n    1:2:void pay():8:9 -> a\n');
    await bugtrail('mappings', 'upload', mapping, '--release', '1.0.0');
    await bugtrail('sourcemaps', 'list');
    expect(printed.at(-1)).toContain('1.0.0  1 file');
    writeFileSync(mapping, 'nothing');
    await expect(bugtrail('mappings', 'upload', mapping, '--release', '2')).rejects.toThrow(
      'not an R8 mapping',
    );
    await expect(bugtrail('mappings', 'upload', 'gone.txt', '--release', '2')).rejects.toThrow(
      'no file',
    );
  });

  it('creates nothing when an origin is wrong', async () => {
    const bugtrail = start();
    await bugtrail('migrate');
    const create = bugtrail('project', 'create', 'X', '--origin', 'shop.example.com/');
    await expect(create).rejects.toThrow('not an origin');
    await bugtrail('project', 'list', '--json');
    expect(lastJson()).toEqual([]);
  });

  it('invites an owner, and gives the same person a new link', async () => {
    const bugtrail = start();
    await bugtrail('migrate');
    await bugtrail('user', 'invite', 'Me@Example.com', '--owner', '--json');
    const first = lastJson<{ email: string; isOwner: boolean; link: string }>();
    expect(first).toMatchObject({ email: 'me@example.com', isOwner: true });
    expect(first.link).toMatch(/^http:\/\/localhost:8787\/#\/invite\/[\w-]{43}$/);
    await bugtrail('user', 'invite', 'me@example.com', '--json');
    const second = lastJson<{ isOwner: boolean; link: string }>();
    expect(second.isOwner).toBe(true);
    expect(second.link).not.toBe(first.link);
    await bugtrail('user', 'list');
    expect(printed.at(-1)).toBe('me@example.com  me  (owner, invited)');
    await expect(bugtrail('user', 'invite', 'nobody')).rejects.toThrow('not an email');
  });

  it('prints issues without the control characters an event may carry', async () => {
    const bugtrail = start();
    await bugtrail('migrate');
    await bugtrail('project', 'create', 'Shop', '--json');
    const { project } = lastJson<{ project: { id: string } }>();
    const { db } = await openLocal(readProject(cwd), false);
    const eventId = crypto.randomUUID();
    const error = { type: 'TypeError', message: 'bad\u001b[2J\u202e\nthing' };
    await d1Storage(db).recordEvent({
      issue: { id: 'i', fingerprint: 'f', culprit: 'submit (a.js)', ...error },
      event: {
        id: eventId,
        projectId: project.id,
        occurredAt: Date.UTC(2026, 0, 2, 3, 4),
        receivedAt: Date.UTC(2026, 0, 2, 3, 4),
        payload: { eventId, timestamp: '2026-01-02T03:04:00Z', platform: 'web', error },
      },
      person: null,
      contentHash: null,
      repeatWindowMs: 0,
      maxEventsPerDay: 10,
    });
    await bugtrail('issues');
    expect(printed.at(-1)).toBe(
      '     1x  2026-01-02 03:04  TypeError: bad [2J thing  in submit (a.js)',
    );
  });
});

it('keeps a separate local database in each project folder', async () => {
  const other = mkdtempSync(join(tmpdir(), 'bugtrail-cli-'));
  try {
    writeFileSync(join(other, 'wrangler.toml'), TOML);
    await start({ openDatabase })('migrate');
    expect(existsSync(join(cwd, '.wrangler', 'state', 'v3', 'd1'))).toBe(true);
    const elsewhere = start({ cwd: other, openDatabase });
    await expect(elsewhere('project', 'list')).rejects.toThrow('not up to date');
  } finally {
    rmSync(other, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

describe('usage', () => {
  it('prints help without a project', async () => {
    rmSync(join(cwd, 'wrangler.toml'));
    await start()();
    expect(printed.at(-1)).toContain('Usage: bugtrail');
    await expect(start()('issues')).rejects.toThrow('No wrangler.toml here');
  });

  it.each([
    [['explode'], 'Unknown command "explode"'],
    [['project'], 'Unknown command "project"'],
    [['deploy', '--force'], '--force'],
    [['project', 'create', 'My', 'shop'], 'Unexpected "shop"'],
  ])('explains %j', async (args, message) => {
    await expect(start()(...args)).rejects.toThrow(message);
  });

  it('does not reach for a remote database before the first deployment', async () => {
    await expect(start()('issues', '--remote')).rejects.toThrow('Run "bugtrail deploy" first');
  });
});
