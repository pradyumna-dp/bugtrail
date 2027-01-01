/**
 * Adds Bugtrail to an existing Cloudflare Worker, mounted on /bugtrail. It writes a file of its own
 * and adds to the Wrangler config; the app's own code is left for the person or agent to change.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { unstable_readConfig } from 'wrangler';
import {
  HYPERDRIVE_PLACEHOLDER,
  MOUNTED_BINDING,
  MOUNTED_LIMITER,
  PLACEHOLDER_ID,
} from './config.js';
import { CliError } from './error.js';

const NEEDED = ['bugtrail-core', 'bugtrail-runtime-workers', 'bugtrail-ui'];
const ASSETS = 'bugtrail-public';
/** The schedule of Bugtrail's cleanup. */
const HOURLY = '17 * * * *';

/** Where an installed package is, looking upwards the way Node does. */
function installed(name: string, from: string): string | undefined {
  for (let folder = resolve(from); ; folder = dirname(folder)) {
    const path = join(folder, 'node_modules', name);
    if (existsSync(join(path, 'package.json'))) return path;
    if (folder === dirname(folder)) return undefined;
  }
}

interface Choice {
  packages: string[];
  devPackages?: string[];
  imports: string[];
  /** Before the imports of a TypeScript file. */
  first?: string;
  /** The type of the binding, and where it comes from. */
  env: string;
  types: string[];
  storage: string;
  size: string;
  config(name: string): string;
  /** What to do before the other steps at the end. */
  next(name: string): string[];
}

const HYPERDRIVE: Pick<Choice, 'env' | 'types' | 'size' | 'config' | 'next'> = {
  env: '  BUGTRAIL_DB: Hyperdrive;',
  types: ['Hyperdrive', 'RateLimit'],
  size: `    // The most that errors may take in the database, in bytes.
    maxDatabaseBytes: 1_000_000_000,`,
  config:
    () => `# The connection to Bugtrail's database. The Worker also needs the flag "nodejs_compat".
[[hyperdrive]]
binding = "BUGTRAIL_DB"
id = "${HYPERDRIVE_PLACEHOLDER}"
`,
  next: (name) => [
    '  add "nodejs_compat" to compatibility_flags, if it is not there',
    '  put the address of the database in .env, as BUGTRAIL_DATABASE_URL=…, and keep that file out of Git',
    `  npx wrangler hyperdrive create ${name} --caching-disabled --connection-string="<the address>"`,
    '                                     and put its ID in place of the zeros',
  ],
};

const CHOICES: Record<string, Choice> = {
  d1: {
    packages: ['bugtrail-storage-d1'],
    imports: ["import { d1Storage } from 'bugtrail-storage-d1';"],
    env: '  BUGTRAIL_DB: D1Database;',
    types: ['D1Database', 'RateLimit'],
    storage: '  storage: d1Storage(env.BUGTRAIL_DB),',
    size: `    // What D1 holds: 500_000_000 on the free plan, 10_000_000_000 on the paid plan.
    maxDatabaseBytes: 500_000_000,`,
    config: (name) => `# Bugtrail's own database, apart from the app's.
[[d1_databases]]
binding = "BUGTRAIL_DB"
database_name = "${name}"
database_id = "${PLACEHOLDER_ID}"
`,
    next: (name) => [`  npx wrangler d1 create ${name}     and put its ID in place of the zeros`],
  },
  postgres: {
    ...HYPERDRIVE,
    packages: ['bugtrail-storage-postgres', 'pg'],
    devPackages: ['@types/pg'],
    imports: [
      "import { postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';",
      "import { Client } from 'pg';",
    ],
    storage: `  // A Worker cannot keep a connection between requests, so each use makes a new one.
  storage: postgresStorage(
    postgresDatabase(() => new Client({ connectionString: env.BUGTRAIL_DB.connectionString })),
  ),`,
  },
  mysql: {
    ...HYPERDRIVE,
    packages: ['bugtrail-storage-mysql', 'mysql2'],
    devPackages: ['@types/node'],
    // The types of mysql2 need it.
    first: '/// <reference types="node" />\n',
    imports: [
      "import { mysqlDatabase, mysqlStorage } from 'bugtrail-storage-mysql';",
      "import { createConnection } from 'mysql2/promise';",
    ],
    storage: `  // A Worker cannot keep a connection between requests, so each use makes a new one.
  storage: mysqlStorage(
    mysqlDatabase(() => {
      const { host, port, user, password, database } = env.BUGTRAIL_DB;
      return createConnection({
        ...{ host, port, user, password, database },
        // Workers may not make code from text.
        disableEval: true,
        // Safe, because this goes to Hyperdrive, inside Cloudflare.
        allowPublicKeyRetrieval: true,
      });
    }),
  ),`,
  },
  turso: {
    packages: ['bugtrail-storage-sqlite'],
    imports: [
      "import { sqliteStorage } from 'bugtrail-storage-sqlite';",
      "import { tursoDatabase } from 'bugtrail-storage-sqlite/turso';",
    ],
    env: '  /** Secrets of the Worker. */\n  BUGTRAIL_TURSO_URL: string;\n  BUGTRAIL_TURSO_TOKEN?: string;',
    types: ['RateLimit'],
    storage: `  storage: sqliteStorage(
    tursoDatabase({ url: env.BUGTRAIL_TURSO_URL, authToken: env.BUGTRAIL_TURSO_TOKEN }),
  ),`,
    size: HYPERDRIVE.size,
    config: () => '',
    next: () => [
      '  add BUGTRAIL_DATABASE = "turso" below [vars] in the Wrangler config, which the commands read',
      '  put BUGTRAIL_TURSO_URL=… and BUGTRAIL_TURSO_TOKEN=… in .env, and keep that file out of Git',
      '  npx wrangler secret put BUGTRAIL_TURSO_URL',
      '  npx wrangler secret put BUGTRAIL_TURSO_TOKEN',
    ],
  },
};

const source = (typed: boolean, choice: Choice) => `${(typed && choice.first) || ''}/**
 * Bugtrail, mounted on /bugtrail in this Worker. Written by "bugtrail init"; change it as you like.
 */
${typed ? `import type { ${choice.types.join(', ')} } from '@cloudflare/workers-types';\n` : ''}import { createWorker, workersRateLimiter } from 'bugtrail-runtime-workers';
${choice.imports.join('\n')}
${
  typed
    ? `
export interface BugtrailEnv {
${choice.env}
  BUGTRAIL_LIMITER: RateLimit;
}
`
    : ''
}
export const bugtrail = createWorker${typed ? '<BugtrailEnv>' : ''}((env) => ({
${choice.storage}
  basePath: '/bugtrail',
  // Keep this the same as the limit in the Wrangler config.
  rateLimiter: workersRateLimiter(env.BUGTRAIL_LIMITER, { eventsPerMinute: 100 }),
  limits: {
    maxEventsPerDay: 5000,
${choice.size}
    // At 90% of that: 'delete-oldest' deletes the oldest events, 'refuse' turns new ones away.
    whenFull: 'delete-oldest',
  },
  retention: { eventDays: 30, issueDays: 90 },
}));
`;

export function init(cwd: string, database = 'd1'): string[] {
  const choice = Object.hasOwn(CHOICES, database) ? CHOICES[database] : undefined;
  if (!choice) throw new CliError('--database has to be d1, postgres, mysql or turso.');

  const config = ['wrangler.toml', 'wrangler.jsonc', 'wrangler.json']
    .map((file) => join(cwd, file))
    .find((file) => existsSync(file));
  if (!config) {
    throw new CliError(
      'There is no Wrangler config here. "init" adds Bugtrail to an existing Cloudflare Worker.\n' +
        'For a Bugtrail of its own, run: npx create-bugtrail my-errors',
    );
  }
  const missing = [...NEEDED, ...choice.packages].filter((name) => !installed(name, cwd));
  if (missing.length > 0) {
    throw new CliError(
      `Install these first, then run this again:\n  npm install ${missing.join(' ')}\n` +
        `  npm install --save-dev ${['bugtrail-cli', 'wrangler', '@cloudflare/workers-types', ...(choice.devPackages ?? [])].join(' ')}`,
    );
  }
  const worker = unstable_readConfig({ config });
  if (!worker.main) throw new CliError('The Wrangler config names no "main" file.');

  const done: string[] = [];
  const typed = ['.ts', '.tsx', '.mts'].includes(extname(worker.main));
  const file = join(dirname(worker.main), typed ? 'bugtrail.ts' : 'bugtrail.js');
  const shown = (path: string) => relative(cwd, path).replaceAll('\\', '/') || '.';
  if (existsSync(file)) done.push(`Kept ${shown(file)}, which was there.`);
  else {
    writeFileSync(file, source(typed, choice));
    done.push(`Wrote ${shown(file)}.`);
  }

  const name = `${worker.name ?? basename(cwd)}-bugtrail`.toLowerCase().slice(-63);
  // Wrangler gives the folder as written, relative to the config.
  const assets = resolve(cwd, worker.assets?.directory ?? ASSETS);
  const blocks: string[] = [];
  const hasDatabase = [...worker.d1_databases, ...worker.hyperdrive].some(
    ({ binding }) => binding === MOUNTED_BINDING,
  );
  if (!hasDatabase && choice.config(name)) blocks.push(choice.config(name));
  const limiters = (worker.ratelimits ?? []) as { name: string }[];
  if (!limiters.some((limiter) => limiter.name === MOUNTED_LIMITER)) {
    blocks.push(`# Events a minute for each ingest key. The namespace ID must be unique in your account.
[[ratelimits]]
name = "BUGTRAIL_LIMITER"
namespace_id = "${1_000_000 + Math.floor(Math.random() * 1_000_000_000)}"
simple = { limit = 100, period = 60 }
`);
  }
  if (!worker.assets) {
    blocks.push(`# The Bugtrail web interface, at /bugtrail/.
[assets]
directory = "./${ASSETS}"
`);
  }
  const crons = worker.triggers.crons ?? [];
  // At least once an hour when only the minute is limited.
  const isHourly = crons.some((cron) => /^\S+(\s+\*){4}$/.test(cron.trim()));
  if (crons.length === 0) {
    blocks.push(`# Deletes expired errors every hour. Needs a "scheduled" handler; see below.
[triggers]
crons = ["${HOURLY}"]
`);
  }

  if (blocks.length > 0) done.push(addToConfig(config, blocks));

  cpSync(join(installed('bugtrail-ui', cwd) as string, 'dist'), join(mkdir(assets), 'bugtrail'), {
    recursive: true,
  });
  done.push(`Copied the web interface to ${shown(join(assets, 'bugtrail'))}.`);
  if (worker.assets) {
    done.push('If your build empties that folder, run "bugtrail init" again after each build.');
  }

  return [
    ...done,
    '',
    `Now add this to ${shown(worker.main)}, first in fetch:`,
    '',
    `  import { bugtrail } from './bugtrail';`,
    '',
    '  const { pathname } = new URL(request.url);',
    "  if (pathname === '/bugtrail' || pathname.startsWith('/bugtrail/')) {",
    '    return bugtrail.fetch(request, env, ctx);',
    '  }',
    '',
    'and in scheduled, before what it already does:',
    '',
    ...(crons.length === 0 || isHourly
      ? ['  await bugtrail.scheduled(controller, env, ctx);']
      : [
          `  if (controller.cron === '${HOURLY}') {`,
          '    return await bugtrail.scheduled(controller, env, ctx);',
          '  }',
          '',
          `Bugtrail has to clean up every hour, and your Worker runs less often. So add "${HOURLY}"`,
          `to crons in ${basename(config)}, next to: ${crons.join(', ')}`,
          'The lines above keep your own scheduled work from running every hour too.',
        ]),
    '',
    'Then:',
    ...choice.next(name),
    '  npx bugtrail migrate --remote',
    '  npx wrangler deploy',
    '  npx bugtrail secret --remote       for alerts: encrypts their addresses and passwords',
    '  write {"url": "https://your-app/bugtrail"} to bugtrail.json',
    '  npx bugtrail user invite you@example.com --owner --remote',
  ];
}

function mkdir(path: string): string {
  mkdirSync(path, { recursive: true });
  return path;
}

/** Adds tables to wrangler.toml, and puts the file back if that made it unreadable. */
function addToConfig(path: string, blocks: string[]): string {
  const added = blocks.join('\n');
  const byHand = `Add this to ${basename(path)} yourself, in its own format:\n\n${added}`;
  if (!path.endsWith('.toml')) return byHand;
  const before = readFileSync(path, 'utf8');
  writeFileSync(path, `${before.trimEnd()}\n\n${added}`);
  try {
    unstable_readConfig({ config: path });
  } catch {
    writeFileSync(path, before);
    return byHand;
  }
  return `Added what was missing to ${basename(path)}; look at the end of it.`;
}
