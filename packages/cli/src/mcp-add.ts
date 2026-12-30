/**
 * Writes the settings that connect a coding agent to Bugtrail's MCP server, in the folder of the
 * app. The agent key is never written: each tool reads it from BUGTRAIL_AGENT_KEY.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CliError } from './error.js';

export const AGENTS = ['claude', 'codex', 'antigravity'] as const;
type Agent = (typeof AGENTS)[number];

const KEY = 'BUGTRAIL_AGENT_KEY';

export function addMcp(cwd: string, agent: string, url: string): string[] {
  if (!AGENTS.includes(agent as Agent)) {
    throw new CliError(`Name your agent: ${AGENTS.join(', ')}.`);
  }
  if (!URL.canParse(url) || !/^https?:/.test(url)) {
    throw new CliError(`"${url}" is not an address, such as https://errors.example.com`);
  }
  const base = url.replace(/\/+$/, '').replace(/\/mcp$/, '');
  const written = {
    claude: () =>
      addToJson(join(cwd, '.mcp.json'), {
        type: 'http',
        url: `${base}/mcp`,
        headers: { Authorization: `Bearer \${${KEY}}` },
      }),
    codex: () => addToToml(join(cwd, '.codex', 'config.toml'), `${base}/mcp`),
    // Antigravity documents no way to put a variable in a header, so it starts the local package,
    // which reads the key itself.
    antigravity: () =>
      addToJson(join(cwd, '.agents', 'mcp_config.json'), {
        command: 'npx',
        args: ['-y', 'bugtrail-mcp'],
        env: { BUGTRAIL_URL: base },
      }),
  }[agent as Agent]();

  return [
    `Wrote ${written}. It holds no key, so it is safe to commit.`,
    '',
    `Create an agent key in Bugtrail, under Settings > Keys, and set it as ${KEY} where you start`,
    'your agent. Then restart the agent.',
    ...(agent === 'codex' ? ['Codex reads this file only in projects you have trusted.'] : []),
  ];
}

function addToJson(path: string, server: object): string {
  let settings: { mcpServers?: Record<string, unknown> } = {};
  if (existsSync(path)) {
    try {
      settings = JSON.parse(readFileSync(path, 'utf8')) as typeof settings;
    } catch {
      throw new CliError(`${path} is not valid JSON, so it was left alone.`);
    }
  }
  settings.mcpServers = { ...settings.mcpServers, bugtrail: server };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`);
  return path;
}

function addToToml(path: string, url: string): string {
  const before = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (/^\s*\[mcp_servers\.("?)bugtrail\1\]/m.test(before)) {
    throw new CliError(`${path} has a bugtrail server already. Change it there.`);
  }
  const block = `[mcp_servers.bugtrail]\nurl = ${JSON.stringify(url)}\nbearer_token_env_var = "${KEY}"\n`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, before ? `${before.trimEnd()}\n\n${block}` : block);
  return path;
}
