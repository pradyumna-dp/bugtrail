import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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

it.each([
  ['inline', []],
  ['queue', ['--queue']],
])('creates a complete project: %s', (mode, options) => {
  expect(create(['my-errors', ...options], cwd)).toContain('npx bugtrail deploy');
  const files = readdirSync(join(cwd, 'my-errors'), { recursive: true, encoding: 'utf8' });
  expect(files.map((file) => file.replaceAll('\\', '/')).sort()).toEqual([
    '.gitignore',
    'README.md',
    'bugtrail.config.ts',
    'package.json',
    'src',
    'src/index.ts',
    'tsconfig.json',
    'wrangler.toml',
  ]);
  for (const file of files) {
    if (statSync(join(cwd, 'my-errors', file)).isFile())
      expect(read(file)).not.toMatch(/\{\{|\}\}/);
  }

  const { name, dependencies } = JSON.parse(read('package.json')) as {
    name: string;
    dependencies: Record<string, string>;
  };
  expect(name).toBe('my-errors');
  const queued = mode === 'queue';
  expect('bugtrail-queue-cloudflare' in dependencies).toBe(queued);
  expect(read('wrangler.toml').includes('my-errors-events-dead')).toBe(queued);
  expect(read('bugtrail.config.ts').includes('cloudflareQueue')).toBe(queued);
});

it.each([
  [[], '500_000_000', 'delete-oldest'],
  [['--plan', 'paid', '--when-full', 'refuse'], '10_000_000_000', 'refuse'],
])('writes the chosen storage limit: %j', (options, bytes, whenFull) => {
  for (const queue of [[], ['--queue']]) {
    create(['my-errors', ...queue, ...options], cwd);
    expect(read('bugtrail.config.ts')).toContain(`maxDatabaseBytes: ${bytes},`);
    expect(read('bugtrail.config.ts')).toContain(`whenFull: '${whenFull}',`);
    rmSync(join(cwd, 'my-errors'), { recursive: true });
  }
});

it('asks only for what the flags left out', async () => {
  const answers = ['3', '2'];
  const ask = async () => answers.shift() ?? '';
  expect(await askForChoices(['my-errors', '--database', 'd1', '--when-full=refuse'], ask)).toEqual(
    ['--plan', 'paid'],
  );
  expect(await askForChoices(['my-errors'], async () => '')).toEqual([
    '--on',
    'cloudflare',
    '--database',
    'd1',
    '--plan',
    'free',
    '--when-full',
    'delete-oldest',
  ]);
});

it('refuses a plan it does not know', () => {
  expect(() => create(['my-errors', '--plan', 'gold'], cwd)).toThrow('free or paid');
  expect(readdirSync(cwd)).toEqual([]);
});

it('never writes into a folder with files in it', () => {
  mkdirSync(join(cwd, 'my-errors'));
  writeFileSync(join(cwd, 'my-errors', 'notes.txt'), 'mine');
  expect(() => create(['my-errors'], cwd)).toThrow('already has files');
  expect(readdirSync(join(cwd, 'my-errors'))).toEqual(['notes.txt']);
});

it.each(['My Errors', '1st', 'a_b', 'end-', 'x'.repeat(41)])('refuses the name %s', (name) => {
  expect(() => create([name], cwd)).toThrow('cannot be used as a name');
  expect(existsSync(join(cwd, name))).toBe(false);
});

it('explains itself', () => {
  expect(create(['--help'], cwd)).toContain('Usage: create-bugtrail');
  expect(() => create([], cwd)).toThrow('Name a folder');
  expect(() => create(['a', 'b'], cwd)).toThrow('Unexpected "b"');
  expect(() => create(['a', '--nope'], cwd)).toThrow('--nope');
});
