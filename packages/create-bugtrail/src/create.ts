import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** A problem the person running the command can fix. */
export class CreateError extends Error {}

/** What D1 holds on each of Cloudflare's plans, in bytes. */
const PLANS: Record<string, string> = { free: '500_000_000', paid: '10_000_000_000' };
const WHEN_FULL = ['delete-oldest', 'refuse'];

const HELP = `Usage: create-bugtrail <folder> [--queue] [--plan free|paid] [--when-full delete-oldest|refuse]

Creates a small project that runs Bugtrail on your own Cloudflare account.

  --queue      Queue events, so a short database failure does not lose them. Meant for Cloudflare's
               paid plan; the free plan's queue covers about 3,300 events a day.
  --plan       Your Cloudflare plan, which sets how much the database holds. Default: free.
  --when-full  What happens when the database is nearly full. Default: delete-oldest.

In a terminal, it asks for the last two when they are not given.`;

const TEMPLATE = fileURLToPath(new URL('../template/', import.meta.url));
const TEXT_FILES = ['package.json', 'wrangler.toml', 'README.md'];

/**
 * Throws what is wrong with the command before anything is asked or written. False when there is
 * only help to print.
 */
export function check(args: string[], cwd: string): boolean {
  const { folder, plan, help, 'when-full': whenFull } = parse(args);
  if (help) return false;
  if (!folder) throw new CreateError(`Name a folder.\n\n${HELP}`);
  if (plan !== undefined && !Object.hasOwn(PLANS, plan)) {
    throw new CreateError(`--plan has to be free or paid.\n\n${HELP}`);
  }
  if (whenFull !== undefined && !WHEN_FULL.includes(whenFull)) {
    throw new CreateError(`--when-full has to be delete-oldest or refuse.\n\n${HELP}`);
  }

  const target = resolve(cwd, folder);
  const name = basename(target);
  // Also the name of the Worker, the database and the queues, which have to share these rules.
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(name) || name.endsWith('-')) {
    throw new CreateError(
      `"${name}" cannot be used as a name. Use up to 40 lowercase letters, digits and hyphens, starting with a letter.`,
    );
  }
  if (existsSync(target) && readdirSync(target).length > 0) {
    throw new CreateError(`${target} already has files in it.`);
  }
  return true;
}

/** Writes the project and returns what to tell the person. Nothing is installed or deployed. */
export function create(args: string[], cwd: string): string {
  if (!check(args, cwd)) return HELP;
  const {
    folder = '',
    queue,
    plan = 'free',
    'when-full': whenFull = 'delete-oldest',
  } = parse(args);
  const target = resolve(cwd, folder);
  const name = basename(target);

  cpSync(join(TEMPLATE, 'base'), target, { recursive: true });
  if (queue) cpSync(join(TEMPLATE, 'queue'), target, { recursive: true, force: true });
  // npm leaves a real .gitignore out of published packages.
  renameSync(join(target, '_gitignore'), join(target, '.gitignore'));

  const values: Record<string, string> = {
    name,
    version: ownVersion(),
    // Has to differ from the other rate limits in the Cloudflare account.
    namespaceId: String(1_000_000 + Math.floor(Math.random() * 1_000_000_000)),
  };
  for (const file of TEXT_FILES) {
    const path = join(target, file);
    const text = readFileSync(path, 'utf8').replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`Unknown placeholder ${match} in ${file}`);
      return value;
    });
    writeFileSync(path, text);
  }

  const config = join(target, 'bugtrail.config.ts');
  writeFileSync(
    config,
    readFileSync(config, 'utf8')
      .replace('maxDatabaseBytes: 500_000_000', `maxDatabaseBytes: ${PLANS[plan]}`)
      .replace("whenFull: 'delete-oldest'", `whenFull: '${whenFull}'`),
  );

  if (queue) {
    const path = join(target, 'package.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
      dependencies: Record<string, string>;
    };
    manifest.dependencies['bugtrail-queue-cloudflare'] = `^${values.version}`;
    manifest.dependencies = Object.fromEntries(Object.entries(manifest.dependencies).sort());
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  }

  return `Created ${target}

Next:
  cd ${folder}
  npm install
  npx wrangler login
  npx bugtrail deploy

The README in that folder also shows how to try it on this computer first.`;
}

function parse(args: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        queue: { type: 'boolean', default: false },
        plan: { type: 'string' },
        'when-full': { type: 'string' },
      },
    });
    if (positionals.length > 1) throw new Error(`Unexpected "${positionals[1]}"`);
    return { folder: positionals[0], ...values };
  } catch (error) {
    throw new CreateError(`${(error as Error).message}\n\n${HELP}`);
  }
}

/** Every Bugtrail package is released under one version, so the template asks for this one. */
function ownVersion(): string {
  const manifest = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(manifest) as { version: string }).version;
}
