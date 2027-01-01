// Uses Bugtrail the way a new user will: packs every package as npm would, creates a project from
// them outside this repository, and follows an error through it. Run "pnpm build" first.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('..', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'bugtrail-template-'));
const project = join(folder, 'my-errors');
const windows = process.platform === 'win32';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };

/** npm and pnpm are .cmd files on Windows, which only a shell can start. */
function run(command, args, cwd) {
  const quoted = windows ? args.map((arg) => `"${arg}"`) : args;
  return execFileSync(command, quoted, { cwd, env, shell: windows, encoding: 'utf8' });
}
const node = (...args) =>
  execFileSync(process.execPath, args, { cwd: project, env, encoding: 'utf8' });
const started = Date.now();
const step = (text) => console.log(`${Math.round((Date.now() - started) / 1000)}s ${text}`);

try {
  step('pack every package');
  run(
    'pnpm',
    ['--filter', './packages/*', 'exec', 'pnpm', 'pack', '--pack-destination', folder],
    repository,
  );
  const tarball = (name) => {
    const file = readdirSync(folder).find((f) => f.replace(/-\d+\.\d+\.\d+.*\.tgz$/, '') === name);
    assert(file, `${name} was not packed`);
    return join(folder, file).replaceAll('\\', '/');
  };

  step('create a project');
  run(
    'npm',
    [
      'exec',
      '--yes',
      `--package=${tarball('create-bugtrail')}`,
      '--',
      'create-bugtrail',
      'my-errors',
      '--queue',
    ],
    folder,
  );

  step('install it from the packed packages');
  const path = join(project, 'package.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  manifest.overrides ??= {};
  for (const group of [manifest.dependencies, manifest.devDependencies]) {
    for (const name of Object.keys(group).filter((n) => n.startsWith('bugtrail-'))) {
      group[name] = `file:${tarball(name)}`;
      manifest.overrides[name] = `$${name}`;
    }
  }
  // Needed by one of those, and not on npm before its first release.
  manifest.overrides['bugtrail-storage-sqlite'] = `file:${tarball('bugtrail-storage-sqlite')}`;
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  run('npm', ['install', '--no-audit', '--no-fund'], project);
  assert(existsSync(join(project, 'node_modules/.bin/bugtrail')), 'npx bugtrail would not work');

  step('type-check and bundle it');
  node('node_modules/typescript/bin/tsc');
  node('node_modules/wrangler/bin/wrangler.js', 'deploy', '--dry-run', '--outdir', 'bundle');

  step('migrate, and create a project with keys');
  const bugtrail = (...args) => node('node_modules/bugtrail-cli/dist/bin.js', ...args);
  assert.match(bugtrail('migrate'), /0001_init\.sql/);
  const {
    ingestKey,
    readKey,
    project: created,
  } = JSON.parse(bugtrail('project', 'create', 'Shop', '--json'));

  step('send an error to the Worker and read it back');
  writeFileSync(
    join(project, 'try.mjs'),
    `import { unstable_startWorker } from 'wrangler';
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
`,
  );
  const result = node('try.mjs', ingestKey, readKey, created.id).trim().split('\n').at(-1);
  assert.deepEqual(JSON.parse(result), {
    status: 202,
    messages: ['from the template'],
    page: true,
    policy: true,
  });
  assert.match(bugtrail('issues'), /1x .* TypeError: from the template/);
  assert.match(bugtrail('user', 'invite', 'me@example.com', '--owner'), /#\/invite\//);
  step('done: the template works');
} catch (error) {
  console.error(error.stdout ?? '', error.stderr ?? '');
  throw error;
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
