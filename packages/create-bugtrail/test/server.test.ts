import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { askForChoices } from '../src/ask.js';
import { create } from '../src/create.js';

let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'create-bugtrail-'));
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));
const read = (file: string) => readFileSync(join(cwd, 'my-errors', file), 'utf8');

it('creates a project for Docker, with passwords of its own', () => {
  const options = ['--on', 'docker', '--size', '2.5', '--when-full', 'refuse'];
  expect(create(['my-errors', ...options], cwd)).toContain('docker compose up -d');
  expect(readdirSync(join(cwd, 'my-errors')).sort()).toEqual([
    '.env',
    '.gitignore',
    'README.md',
    'compose.yaml',
  ]);
  expect(read('compose.yaml')).toMatch(/image: ghcr\.io\/pradyumna-dp\/bugtrail:\d+\.\d+\.\d+\n/);
  expect(read('compose.yaml')).not.toContain('{{');
  expect(read('README.md')).toMatch(/^# my-errors\n/);
  expect(read('.env')).toMatch(/^DATABASE_PASSWORD=[0-9a-f]{64}$/m);
  expect(read('.env')).toMatch(/^BUGTRAIL_SECRET=[0-9a-f]{64}$/m);
  expect(read('.env')).toContain('BUGTRAIL_MAX_DATABASE_GB=2.5\nBUGTRAIL_WHEN_FULL=refuse\n');
  const first = read('.env');
  rmSync(join(cwd, 'my-errors'), { recursive: true });
  create(['my-errors', ...options], cwd);
  expect(read('.env')).not.toBe(first);
});

it.each([
  ['sqlite', 'bugtrail-storage-sqlite', 'BUGTRAIL_DATABASE_URL=sqlite:./bugtrail.db\n'],
  ['postgres', 'pg', 'BUGTRAIL_DATABASE_URL=\n'],
  ['mysql', 'mysql2', 'BUGTRAIL_DATABASE_URL=\n'],
  ['turso', 'bugtrail-storage-sqlite', 'BUGTRAIL_DATABASE_TOKEN=\n'],
])('creates a project for Node with %s', (database, needed, setting) => {
  const said = create(['my-errors', '--on', 'node', '--database', database], cwd);
  expect(said).toContain('npm start');
  expect(said.includes('open the file .env')).toBe(database !== 'sqlite');
  const { dependencies } = JSON.parse(read('package.json'));
  expect(dependencies[needed]).toMatch(/^\^\d/);
  expect(dependencies['bugtrail-runtime-node']).toMatch(/^\^\d+\.\d+\.\d+$/);
  expect(read('.env')).toContain(setting);
  expect(read('README.md')).not.toMatch(/\{\{/);
});

it('asks about a server only what a server needs', async () => {
  const asking = (answers: string[]) => async (question: string) => {
    expect(question).not.toContain('Cloudflare plan');
    return answers.shift() ?? '';
  };
  expect(await askForChoices(['my-errors'], asking(['2', '5', '2']))).toEqual([
    '--on',
    'docker',
    '--size',
    '5',
    '--when-full',
    'refuse',
  ]);
  expect(await askForChoices(['my-errors', '--on', 'node'], asking(['2', '', '']))).toEqual([
    '--database',
    'postgres',
    '--size',
    '1',
    '--when-full',
    'delete-oldest',
  ]);
});

it.each([
  [['--on', 'moon'], 'cloudflare, docker or node'],
  [['--on', 'docker', '--database', 'mysql'], 'brings its own Postgres'],
  [['--on', 'node', '--database', 'd1'], 'sqlite, postgres, mysql or turso'],
  [['--on', 'node', '--plan', 'free'], 'use --size'],
  [['--on', 'node', '--queue'], 'for Cloudflare'],
  [['--database', 'sqlite'], 'd1, postgres, mysql or turso'],
])('refuses %j', (options, message) => {
  expect(() => create(['my-errors', ...options], cwd)).toThrow(message);
  expect(readdirSync(cwd)).toEqual([]);
});
