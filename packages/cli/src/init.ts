/**
 * Adds Bugtrail to an existing Cloudflare Worker, mounted on /bugtrail. It writes a file of its own
 * and adds to the Wrangler config; the app's own code is left for the person or agent to change.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { MOUNTED_BINDING, MOUNTED_LIMITER } from './config.js';
import { CHOICES, type Choice, MOUNTED } from './database-code.js';
import { CliError } from './error.js';
import { loadWrangler } from './load-wrangler.js';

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

const source = (typed: boolean, choice: Choice) => `${(typed && choice.first) || ''}/**
 * Bugtrail, mounted on /bugtrail in this Worker. Written by "bugtrail init"; change it as you like.
 */
${typed ? `import type { ${[...choice.types, 'RateLimit'].join(', ')} } from '@cloudflare/workers-types';\n` : ''}import { createWorker, workersRateLimiter } from 'bugtrail-runtime-workers';
${choice.imports.join('\n')}
${
  typed
    ? `
export interface BugtrailEnv {
${choice.env(MOUNTED)}
  BUGTRAIL_LIMITER: RateLimit;
}
`
    : ''
}
export const bugtrail = createWorker${typed ? '<BugtrailEnv>' : ''}((env) => ({
  storage: ${choice.storage(MOUNTED, '  ')},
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
  const worker = loadWrangler().unstable_readConfig({ config });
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
  const block = database === 'turso' ? '' : choice.config(MOUNTED, name);
  if (!hasDatabase && block)
    blocks.push(`# Bugtrail's own database, apart from the app's.\n${block}`);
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
    ...choice.next(name, MOUNTED),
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
    loadWrangler().unstable_readConfig({ config: path });
  } catch {
    writeFileSync(path, before);
    return byHand;
  }
  return `Added what was missing to ${basename(path)}; look at the end of it.`;
}
