// Uses Bugtrail the way a new user will: packs every package as npm would, creates projects from
// them outside this repository, one for each kind of database, and follows an error through each.
// Run "pnpm build" first. Name databases to test only those: pnpm test:template d1 turso
//
// Postgres and MySQL need a server, such as BUGTRAIL_TEST_POSTGRES_URL=postgres://postgres@127.0.0.1/postgres
// or BUGTRAIL_TEST_MYSQL_URL=mysql://root@127.0.0.1. Without one, it only checks that those projects build.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startLibsqlServer } from '../packages/storage-sqlite/test/libsql-server.ts';

const repository = fileURLToPath(new URL('..', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'bugtrail-template-'));
const windows = process.platform === 'win32';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const databases = process.argv.slice(2);
if (databases.length === 0) databases.push('d1', 'turso', 'postgres', 'mysql', 'mix', 'server');

/** npm and pnpm are .cmd files on Windows, which only a shell can start. */
function run(command, args, cwd) {
  const quoted = windows ? args.map((arg) => `"${arg}"`) : args;
  return execFileSync(command, quoted, { cwd, env, shell: windows, encoding: 'utf8' });
}
const started = Date.now();
const step = (text) => console.log(`${Math.round((Date.now() - started) / 1000)}s ${text}`);

const tarball = (name) => {
  const file = readdirSync(folder).find((f) => f.replace(/-\d+\.\d+\.\d+.*\.tgz$/, '') === name);
  assert(file, `${name} was not packed`);
  return join(folder, file).replaceAll('\\', '/');
};

/** Gives the project a database on this computer, if there is one, and returns how to remove it. */
async function startDatabase(kind, project, suffix) {
  const use = (file, line) => appendFileSync(join(project, file), `${line}\n`);
  if (kind === 'd1') return () => {};
  if (kind === 'turso') {
    const server = await startLibsqlServer('made-up');
    writeFileSync(join(project, '.dev.vars'), '');
    use('.dev.vars', `BUGTRAIL_TURSO_URL${suffix}=${server.url}`);
    use('.dev.vars', `BUGTRAIL_TURSO_TOKEN${suffix}=made-up`);
    return () => server.close();
  }
  const url = process.env[`BUGTRAIL_TEST_${kind.toUpperCase()}_URL`];
  if (!url) return null;
  const require = createRequire(join(project, 'package.json'));
  const load = (name) => import(pathToFileURL(require.resolve(name)).href);
  const admin =
    kind === 'postgres'
      ? new (await load('pg')).default.Pool({ connectionString: url })
      : (await load('mysql2/promise')).createPool({ uri: url, allowPublicKeyRetrieval: true });
  const name = `bugtrail_template_${kind}_${Date.now()}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const address = new URL(url);
  address.pathname = `/${name}`;
  // Wrangler insists on one, also where the server does not ask for it.
  address.password ||= 'none';
  use('.env', `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB${suffix}=${address.href}`);
  return async () => {
    await admin.query(`DROP DATABASE ${name}${kind === 'postgres' ? ' WITH (FORCE)' : ''}`);
    await admin.end();
  };
}

const TRY = `import { unstable_startWorker } from 'wrangler';
// The command "wrangler dev" does this itself.
try { process.loadEnvFile('.env'); } catch {}
const [ingestKey, readKey, projectId] = process.argv.slice(2);
const worker = await unstable_startWorker({
  config: 'wrangler.toml',
  dev: { server: { port: 0 }, inspector: false, persist: '.wrangler/state', logLevel: 'error' },
});
await worker.ready;
const { origin } = await worker.url;
const api = origin + '/api/v1/';
const page = await fetch(origin + '/');
const policy = page.headers.get('content-security-policy');
const event = {
  eventId: crypto.randomUUID(),
  timestamp: new Date().toISOString(),
  platform: 'web',
  error: { type: 'TypeError', message: 'from the template' },
};
const sent = await fetch(api + 'events', {
  method: 'POST',
  headers: { 'x-bugtrail-key': ingestKey },
  body: JSON.stringify({ events: [event] }),
});
let items = [];
for (let i = 0; i < 100 && items.length === 0; i++) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  const response = await fetch(api + 'projects/' + projectId + '/issues', {
    headers: { authorization: 'Bearer ' + readKey },
  });
  ({ items = [] } = await response.json());
}
await worker.dispose();
console.log(JSON.stringify({ status: sent.status, messages: items.map((i) => i.message), page: (await page.text()).includes('<title>Bugtrail</title>'), policy: policy?.startsWith("default-src 'self'") }));
process.exit(0);
`;

/** A main database on D1, and one of each other kind that single projects use. */
const MIX = ['d1', 'turso', 'postgres', 'mysql'];

/** Has npm take every package of ours from the packed files, and not from its registry. */
function usePacked(manifest) {
  manifest.overrides ??= {};
  const own = new Set();
  for (const group of [manifest.dependencies, manifest.devDependencies]) {
    for (const dependency of Object.keys(group ?? {}).filter((n) => n.startsWith('bugtrail-'))) {
      group[dependency] = `file:${tarball(dependency)}`;
      manifest.overrides[dependency] = group[dependency];
      own.add(dependency);
    }
  }
  // Needed by one of those, and not on npm before this version is.
  for (const dependency of ['runtime-node', 'storage-d1', 'storage-sqlite']) {
    const name = `bugtrail-${dependency}`;
    if (!own.has(name)) manifest.overrides[name] = `file:${tarball(name)}`;
  }
}

async function useProject(kind) {
  const isMix = kind === 'mix';
  const name = `my-${kind}`;
  const project = join(folder, name);
  const node = (...args) =>
    execFileSync(process.execPath, args, { cwd: project, env, encoding: 'utf8' });

  step(`${kind}: create a project`);
  const create = `--package=${tarball('create-bugtrail')}`;
  const options = ['--queue', '--database', isMix ? 'd1' : kind];
  run('npm', ['exec', '--yes', create, '--', 'create-bugtrail', name, ...options], folder);

  step(`${kind}: install it from the packed packages`);
  const path = join(project, 'package.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  if (isMix) {
    // What "database add" says to install.
    for (const engine of ['sqlite', 'postgres', 'mysql']) {
      manifest.dependencies[`bugtrail-storage-${engine}`] = '*';
    }
    Object.assign(manifest.dependencies, { pg: '^8.23.1', mysql2: '^3.27.0' });
    Object.assign(manifest.devDependencies, { '@types/pg': '^8.23.1', '@types/node': '^22.19.0' });
  }
  usePacked(manifest);
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  run('npm', ['install', '--no-audit', '--no-fund'], project);
  assert(existsSync(join(project, 'node_modules/.bin/bugtrail')), 'npx bugtrail would not work');

  if (isMix) {
    for (const other of MIX) {
      node('node_modules/bugtrail-cli/dist/bin.js', 'database', 'add', other, '--database', other);
    }
  }
  step(`${kind}: type-check and bundle it`);
  node('node_modules/typescript/bin/tsc');
  node('node_modules/wrangler/bin/wrangler.js', 'deploy', '--dry-run', '--outdir', 'bundle');

  const started = [];
  for (const one of isMix ? MIX : [kind]) {
    const remove = await startDatabase(one, project, isMix ? `_${one.toUpperCase()}` : '');
    if (remove) started.push({ one, remove });
  }
  if (started.length === 0) return step(`${kind}: it builds; there is no server here to try it on`);
  if (isMix && started.length < MIX.length) {
    step(`mix: there is no server here for all of them, so it tries ${started.map((s) => s.one)}`);
    withoutOthers(project, started);
  }
  try {
    step(`${kind}: migrate, and create a project with keys`);
    const bugtrail = (...args) =>
      command(project, 'node_modules/bugtrail-cli/dist/bin.js', ...args);
    assert.match(await bugtrail('migrate'), /0001_init\.sql/);
    for (const other of isMix ? started.map(({ one }) => one) : [null]) {
      const place = other === null ? [] : ['--in', other];
      const {
        ingestKey,
        readKey,
        project: created,
      } = JSON.parse(await bugtrail('project', 'create', `Shop ${other}`, ...place, '--json'));

      step(`${kind}: send an error to the Worker and read it back ${other ? `from ${other}` : ''}`);
      writeFileSync(join(project, 'try.mjs'), TRY);
      const output = await command(project, 'try.mjs', ingestKey, readKey, created.id);
      assert.deepEqual(JSON.parse(output.trim().split('\n').at(-1)), {
        status: 202,
        messages: ['from the template'],
        page: true,
        policy: true,
      });
      assert.match(await bugtrail('issues', created.id), /1x .* TypeError: from the template/);
    }
    assert.match(await bugtrail('user', 'invite', 'me@example.com', '--owner'), /#\/invite\//);
  } finally {
    for (const { remove } of started) await remove();
  }
}

/** A server of its own, on Node.js with a SQLite file, and no wrangler anywhere. */
async function useServer() {
  const project = join(folder, 'my-server');
  step('server: create a project, and install it from the packed packages');
  const create = `--package=${tarball('create-bugtrail')}`;
  run(
    'npm',
    ['exec', '--yes', create, '--', 'create-bugtrail', 'my-server', '--on', 'node'],
    folder,
  );
  const path = join(project, 'package.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  usePacked(manifest);
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  run('npm', ['install', '--no-audit', '--no-fund'], project);
  assert(!existsSync(join(project, 'node_modules/wrangler')), 'a server does not need wrangler');

  step('server: migrate, and create a project with keys');
  const bugtrail = (...args) => command(project, 'node_modules/bugtrail-cli/dist/bin.js', ...args);
  assert.match(await bugtrail('migrate'), /0001_init\.sql/);
  const { ingestKey, project: made } = JSON.parse(
    await bugtrail('project', 'create', 'Shop', '--json'),
  );

  step('server: start it, send an error and read it back');
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const server = spawn(process.execPath, ['node_modules/bugtrail-runtime-node/dist/bin.js'], {
    cwd: project,
    env: { ...env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await once(server.stdout, 'data');
    const url = `http://127.0.0.1:${port}`;
    assert.match(await (await fetch(url)).text(), /<title>Bugtrail<\/title>/);
    const event = {
      eventId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      platform: 'node',
      error: { type: 'TypeError', message: 'from the server' },
    };
    const sent = await fetch(`${url}/api/v1/events`, {
      method: 'POST',
      headers: { 'x-bugtrail-key': ingestKey },
      body: JSON.stringify({ events: [event] }),
    });
    assert.equal(sent.status, 202);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.match(await bugtrail('issues', made.id), /1x .* TypeError: from the server/);
  } finally {
    server.kill();
    await once(server, 'exit');
  }
}

/** Takes out of wrangler.toml what has no server, because Wrangler does not start with it. */
function withoutOthers(project, started) {
  const path = join(project, 'wrangler.toml');
  const names = started.map(({ one }) => `"DB_${one.toUpperCase()}"`);
  const blocks = readFileSync(path, 'utf8').split(/\n(?=\[)/);
  const kept = blocks.filter(
    (block) => !block.startsWith('[[hyperdrive]]') || names.some((name) => block.includes(name)),
  );
  writeFileSync(path, kept.join('\n'));
}

/** Without blocking this process, which plays the database server of Turso. */
function command(cwd, ...args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, args, { cwd, env }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stdout, stderr }));
      else resolve(stdout);
    });
  });
}

try {
  step('pack every package');
  run(
    'pnpm',
    ['--filter', './packages/*', 'exec', 'pnpm', 'pack', '--pack-destination', folder],
    repository,
  );
  for (const kind of databases) await (kind === 'server' ? useServer() : useProject(kind));
  step('done: the template works');
} catch (error) {
  console.error(error.stdout ?? '', error.stderr ?? '');
  // Shows on the page of a run on GitHub, also for those who cannot read its log.
  const text = `${error.stack}\n${String(error.stdout ?? '').slice(-1200)}\n${String(error.stderr ?? '').slice(-1200)}`;
  if (process.env.CI) console.log(`::error::${text.replaceAll('\n', '%0A')}`);
  throw error;
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
