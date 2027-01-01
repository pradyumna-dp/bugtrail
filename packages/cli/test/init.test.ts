import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readProject } from '../src/config.js';
import { init } from '../src/init.js';
import { addMcp } from '../src/mcp-add.js';

let cwd: string;
const write = (file: string, text: string) => writeFileSync(join(cwd, file), text);
const read = (file: string) => readFileSync(join(cwd, file), 'utf8');
const APP = `name = "shop"
main = "src/index.ts"
compatibility_date = "2026-12-01"

[[d1_databases]]
binding = "DB"
database_name = "shop"
database_id = "11111111-1111-1111-1111-111111111111"
`;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'bugtrail-init-'));
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

function app(config = APP) {
  write('wrangler.toml', config);
  mkdirSync(join(cwd, 'src'));
  write('src/index.ts', 'export default {};\n');
  for (const name of ['core', 'runtime-workers', 'storage-d1', 'storage-postgres', 'ui']) {
    const folder = join(cwd, 'node_modules', `bugtrail-${name}`);
    mkdirSync(join(folder, 'dist'), { recursive: true });
    writeFileSync(join(folder, 'package.json'), '{}');
    writeFileSync(join(folder, 'dist', 'index.html'), '<html>');
  }
}

describe('init', () => {
  it('connects another database through Hyperdrive, beside the one of the app', () => {
    app(`${APP}\n[[hyperdrive]]\nbinding = "DB2"\nid = "1"\n`);
    expect(() => init(cwd, 'postgres')).toThrow('npm install pg\n');
    mkdirSync(join(cwd, 'node_modules', 'pg'));
    write('node_modules/pg/package.json', '{}');
    const said = init(cwd, 'postgres').join('\n');
    expect(said).toContain('wrangler hyperdrive create shop-bugtrail --caching-disabled');
    expect(said).not.toContain('d1');
    expect(read('src/bugtrail.ts')).toContain('const { connectionString } = env.BUGTRAIL_DB;');
    expect(readProject(cwd)).toMatchObject({
      isMounted: true,
      database: { kind: 'server', binding: 'BUGTRAIL_DB' },
    });
    expect(() => init(cwd, 'oracle')).toThrow('d1, postgres, mysql or turso');
  });

  it('adds Bugtrail beside what the app has, and can run again', () => {
    app();
    const said = init(cwd).join('\n');
    expect(said).toContain('bugtrail.fetch(request, env, ctx)');
    expect(said).toContain('wrangler d1 create shop-bugtrail');
    expect(read('src/bugtrail.ts')).toContain("basePath: '/bugtrail'");
    expect(read('bugtrail-public/bugtrail/index.html')).toBe('<html>');
    const config = read('wrangler.toml');
    expect(config.startsWith(APP.trimEnd())).toBe(true);
    for (const part of ['BUGTRAIL_DB', 'BUGTRAIL_LIMITER', '[assets]', '[triggers]']) {
      expect(config).toContain(part);
    }
    // The other commands have to use Bugtrail's database, not the app's.
    expect(readProject(cwd).database).toMatchObject({ name: 'shop-bugtrail' });

    write('src/bugtrail.ts', '// mine');
    init(cwd);
    expect(read('wrangler.toml')).toBe(config);
    expect(read('src/bugtrail.ts')).toBe('// mine');
  });

  it('keeps the schedule and the asset folder the app already has', () => {
    app(`${APP}\n[assets]\ndirectory = "./public"\n\n[triggers]\ncrons = ["0 3 * * *"]\n`);
    const said = init(cwd).join('\n');
    expect(said).toContain('empties that folder');
    expect(said).toContain('add "17 * * * *"');
    expect(said).toContain("if (controller.cron === '17 * * * *')");
    expect(read('public/bugtrail/index.html')).toBe('<html>');
    expect(read('wrangler.toml').match(/\[triggers\]|\[assets\]/g)).toHaveLength(2);
  });

  it('is content with a schedule that runs every hour', () => {
    app(`${APP}\n[triggers]\ncrons = ["0 3 * * *", "*/5 * * * *"]\n`);
    expect(init(cwd).join('\n')).not.toContain('controller.cron');
  });

  it('writes nothing until the packages are installed', () => {
    write('wrangler.toml', APP);
    expect(() => init(cwd)).toThrow('npm install bugtrail-core');
    expect(read('wrangler.toml')).toBe(APP);
    rmSync(join(cwd, 'wrangler.toml'));
    expect(() => init(cwd)).toThrow('create-bugtrail');
  });
});

describe('mcp add', () => {
  const url = 'https://errors.example.com/';

  it('writes each agent’s settings, keeping others and never a key', () => {
    write('.mcp.json', '{"mcpServers":{"other":{"command":"x"}}}');
    addMcp(cwd, 'claude', url);
    expect(JSON.parse(read('.mcp.json')).mcpServers).toEqual({
      other: { command: 'x' },
      bugtrail: {
        type: 'http',
        url: 'https://errors.example.com/mcp',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code fills this in.
        headers: { Authorization: 'Bearer ${BUGTRAIL_AGENT_KEY}' },
      },
    });
    addMcp(cwd, 'codex', url);
    expect(read('.codex/config.toml')).toContain('bearer_token_env_var = "BUGTRAIL_AGENT_KEY"');
    expect(() => addMcp(cwd, 'codex', url)).toThrow('already');
    addMcp(cwd, 'antigravity', url);
    expect(JSON.parse(read('.agents/mcp_config.json')).mcpServers.bugtrail).toMatchObject({
      command: 'npx',
      env: { BUGTRAIL_URL: 'https://errors.example.com' },
    });
  });

  it('refuses what it cannot do safely', () => {
    expect(() => addMcp(cwd, 'emacs', url)).toThrow('claude, codex, antigravity');
    expect(() => addMcp(cwd, 'claude', 'errors.example.com')).toThrow('not an address');
    write('.mcp.json', 'not json');
    expect(() => addMcp(cwd, 'claude', url)).toThrow('left alone');
    expect(read('.mcp.json')).toBe('not json');
  });
});
