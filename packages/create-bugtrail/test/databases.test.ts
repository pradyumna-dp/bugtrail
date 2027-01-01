import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { askForChoices } from '../src/ask.js';
import { create } from '../src/create.js';

let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'create-bugtrail-'));
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));
const read = (file: string) => readFileSync(join(cwd, 'my-errors', file), 'utf8');

describe.each([
  ['postgres', 'bugtrail-storage-postgres', '.env,.gitignore', 'BUGTRAIL_DATABASE_URL='],
  ['mysql', 'bugtrail-storage-mysql', '.env,.gitignore', 'BUGTRAIL_DATABASE_URL='],
  ['turso', 'bugtrail-storage-sqlite', '.dev.vars,.env,.gitignore', 'BUGTRAIL_TURSO_TOKEN='],
])('a project with %s', (database, storage, hidden, secret) => {
  it.each([[[]], [['--queue']]])('has what it needs, and nothing of D1: %j', (queue) => {
    const said = create(['my-errors', '--database', database, '--size', '2.5', ...queue], cwd);
    expect(said).toContain('open the file .env');
    const files = readdirSync(join(cwd, 'my-errors'));
    expect(files.filter((file) => file.startsWith('.')).join()).toBe(hidden);

    const config = read('bugtrail.config.ts');
    expect(config).toContain(`from '${storage}`);
    expect(config).toContain('maxDatabaseBytes: 2_500_000_000,');
    for (const file of ['bugtrail.config.ts', 'wrangler.toml', 'package.json', 'README.md']) {
      expect(read(file)).not.toMatch(/\bD1|d1_|-d1\b|\{\{|\n\n\n/);
    }
    const { dependencies } = JSON.parse(read('package.json'));
    expect(dependencies[storage]).toMatch(/^\^\d/);
    expect(Object.keys(dependencies)).toEqual(Object.keys(dependencies).sort());
    expect('bugtrail-queue-cloudflare' in dependencies).toBe(queue.length > 0);
    expect(read('wrangler.toml').includes('queues.consumers')).toBe(queue.length > 0);

    // The places for secrets are empty, and Git leaves the files out.
    expect(read('.env')).toMatch(new RegExp(`^${secret}$`, 'm'));
    const ignored = read('.gitignore').split(/\r?\n/);
    for (const file of hidden.split(',').slice(0, -1)) expect(ignored).toContain(file);
  });
});

describe('the questions', () => {
  const answering = (...answers: string[]) => {
    const asked: string[] = [];
    const ask = async (question: string) => {
      asked.push(question);
      return answers.shift() ?? '';
    };
    return { ask, asked };
  };

  it('asks for a size in place of a plan, and again after a wrong answer', async () => {
    const { ask, asked } = answering('1', '9', '2', 'lots', '0', '2,5', '2');
    expect(await askForChoices(['my-errors'], ask)).toEqual([
      '--on',
      'cloudflare',
      '--database',
      'postgres',
      '--size',
      '2.5',
      '--when-full',
      'refuse',
    ]);
    expect(asked[1]).toContain('4) Turso');
    expect(asked[3]).toContain('100,000 queries a day');
  });

  it('asks nothing when the flags say it all', async () => {
    const { ask, asked } = answering();
    for (const args of [
      ['x', '--database=turso', '--size', '1', '--when-full', 'refuse'],
      ['x', '--plan', 'paid', '--when-full', 'refuse'],
    ]) {
      expect(await askForChoices(args, ask)).toEqual([]);
    }
    expect(asked).toEqual([]);
  });
});

it.each([
  [['--database', 'oracle'], 'd1, postgres, mysql or turso'],
  [['--database', 'mysql', '--plan', 'paid'], 'use --size instead of --plan'],
  [['--size', '3'], 'use --plan instead of --size'],
  [['--database', 'turso', '--size', 'big'], 'a number of GB'],
])('refuses %j', (options, message) => {
  expect(() => create(['my-errors', ...options], cwd)).toThrow(message);
  expect(readdirSync(cwd)).toEqual([]);
});
