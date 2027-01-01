// Runs the Go and Rust examples against a real server and looks at what arrives.
// Needs Go or Rust. Run "pnpm build" first. Usage: node scripts/test-otlp.mjs go rust
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createKey, createProject } from '../packages/core/dist/index.js';
import { start } from '../packages/runtime-node/dist/index.js';
import { openSqliteFile } from '../packages/storage-sqlite/dist/file.js';
import { sqliteStorage } from '../packages/storage-sqlite/dist/index.js';

const repository = fileURLToPath(new URL('..', import.meta.url));
const path = join(mkdtempSync(join(tmpdir(), 'bugtrail-otlp-')), 'errors.db');
const server = await start({
  BUGTRAIL_DATABASE_URL: `sqlite:${path.replaceAll('\\', '/')}`,
  BUGTRAIL_MIGRATE: 'true',
  PORT: '0',
});
const db = openSqliteFile(path);
const storage = sqliteStorage(db);

const LANGUAGES = {
  go() {
    const cwd = join(repository, 'examples/go');
    const run = (...args) => execFileSync('go', args, { cwd, stdio: 'pipe', env: process.env });
    if (!readdirSync(cwd).includes('go.sum')) run('mod', 'tidy');
    return { command: 'go', args: ['run', '.'], cwd };
  },
  rust: () => ({
    command: 'cargo',
    args: ['run', '--release', '--quiet'],
    cwd: join(repository, 'examples/rust'),
  }),
};
const EXPECTED = {
  go: [
    ['*fmt.wrapError', 'could not pay order 17: card refused', /^main\.checkout$/, 'main.go'],
    [/runtime/, 'assignment to entry in nil map', /^main\.crash$/, 'main.go'],
  ],
  rust: [
    ['PaymentError', 'card refused for order 17', /(?:^|::)main$/, 'main.rs'],
    ['panic', /index out of bounds/, /(?:^|::)crash$/, 'main.rs'],
  ],
};

try {
  for (const language of process.argv.slice(2)) {
    const project = await createProject(storage, { name: language });
    const { key } = await createKey(storage, {
      type: 'ingest',
      name: language,
      projectIds: [project.id],
    });
    const { command, args, cwd } = LANGUAGES[language]();
    // Without blocking this process, which is also the server.
    await promisify(execFile)(command, args, {
      cwd,
      env: {
        ...process.env,
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `${server.url}/otlp/v1/traces`,
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `${server.url}/otlp/v1/logs`,
        OTEL_EXPORTER_OTLP_HEADERS: `x-bugtrail-key=${key}`,
        OTEL_SERVICE_NAME: 'shop',
        OTEL_RESOURCE_ATTRIBUTES: 'service.version=1.4.0,deployment.environment.name=production',
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const { items } = await storage.listIssues(project.id, { limit: 10 });
    const events = [];
    for (const { id } of items) events.push(...(await storage.listEvents(id, { limit: 5 })).items);
    const found = events.map(({ payload }) => payload);
    console.log(JSON.stringify(found, null, 1));
    for (const [type, message, name, file] of EXPECTED[language]) {
      const is = (wanted, value) =>
        wanted instanceof RegExp ? wanted.test(value) : wanted === value;
      const one = found.find(({ error }) => is(type, error.type) && is(message, error.message));
      assert(
        one,
        `${language}: no ${type}: ${message} in ${JSON.stringify(found.map((e) => e.error))}`,
      );
      const own = one.error.frames?.find((frame) => name.test(frame.function ?? ''));
      assert(
        own?.file?.endsWith(file) && own.line > 0,
        `${language}: ${JSON.stringify(one.error)}`,
      );
      assert.equal(one.platform, language);
      assert.equal(one.release, '1.4.0');
      assert.equal(one.environment, 'production');
      assert.deepEqual(one.tags, { service: 'shop' });
    }
    assert.equal(found.length, EXPECTED[language].length);
    console.log(`${language}: both errors arrived`);
  }
} catch (error) {
  console.error(error);
  const text = `${error?.stack ?? error}\n${error?.stdout ?? ''}`.slice(0, 3500);
  console.log(`::error::${text.replaceAll('\n', '%0A')}`);
  process.exitCode = 1;
} finally {
  db.close();
  await server.close();
}
