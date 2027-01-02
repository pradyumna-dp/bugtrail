import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DATABASES, isDatabase } from './databases.js';
import { isServerDatabase, SERVER_DATABASES, serverSettings } from './server.js';

/** A problem the person running the command can fix. */
export class CreateError extends Error {}

/** What D1 holds on each of Cloudflare's plans, in bytes. */
const PLANS: Record<string, string> = { free: '500_000_000', paid: '10_000_000_000' };
const WHEN_FULL = ['delete-oldest', 'refuse'];
const PLACES = ['cloudflare', 'docker', 'node'];

const HELP = `Usage: create-bugtrail <folder> [--on cloudflare|docker|node]
                       [--database d1|postgres|mysql|turso|sqlite] [--queue]
                       [--plan free|paid | --size <GB>] [--when-full delete-oldest|refuse]

Creates a small project that runs Bugtrail on your own Cloudflare account, or on your own server.

  --on         Where it runs. Default: cloudflare. With docker, it brings its own Postgres.
  --database   Where errors are stored. Default: d1, Cloudflare's own database; with --on node, a
               SQLite file.
  --queue      On Cloudflare: queue events, so a short database failure does not lose them. Meant for Cloudflare's
               paid plan; the free plan's queue covers about 3,300 events a day.
  --plan       With d1: your Cloudflare plan, which sets how much the database holds. Default: free.
  --size       With another database: how many GB errors may take in it. Default: 1.
  --when-full  What happens when the database is nearly full. Default: delete-oldest.

In a terminal, it asks for what is not given, except --queue.`;

const TEMPLATE = fileURLToPath(new URL('../template/', import.meta.url));
const TEXT_FILES = ['package.json', 'wrangler.toml', 'README.md'];

/**
 * Throws what is wrong with the command before anything is asked or written. False when there is
 * only help to print.
 */
export function check(args: string[], cwd: string): boolean {
  const {
    folder,
    plan,
    size,
    help,
    queue,
    on: place = 'cloudflare',
    database: chosen,
    'when-full': whenFull,
  } = parse(args);
  const database = chosen ?? 'd1';
  if (help) return false;
  if (!folder) throw new CreateError(`Name a folder.\n\n${HELP}`);
  if (!PLACES.includes(place)) {
    throw new CreateError(`--on has to be cloudflare, docker or node.\n\n${HELP}`);
  }
  if (place !== 'cloudflare') checkServer(place, { chosen, plan, queue });
  else if (!isDatabase(database)) {
    throw new CreateError(`--database has to be d1, postgres, mysql or turso.\n\n${HELP}`);
  }
  if (place === 'cloudflare' && (database === 'd1' ? size !== undefined : plan !== undefined)) {
    const [wrong, right] = database === 'd1' ? ['size', 'plan'] : ['plan', 'size'];
    throw new CreateError(`With --database ${database}, use --${right} instead of --${wrong}.`);
  }
  if (size !== undefined && !isSize(size)) {
    throw new CreateError('--size has to be a number of GB, such as 1 or 0.5.');
  }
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

function checkServer(
  place: string,
  { chosen, plan, queue }: { chosen: string | undefined; plan: string | undefined; queue: boolean },
): void {
  if (plan !== undefined)
    throw new CreateError(`With --on ${place}, use --size instead of --plan.`);
  if (queue) throw new CreateError('--queue is for Cloudflare. With Postgres, a server has one.');
  if (place === 'docker' && chosen !== undefined) {
    throw new CreateError(
      '--on docker brings its own Postgres, so leave out --database. You can change the address later.',
    );
  }
  if (chosen !== undefined && !isServerDatabase(chosen)) {
    throw new CreateError('With --on node, --database has to be sqlite, postgres, mysql or turso.');
  }
}

/** Writes the project and returns what to tell the person. Nothing is installed or deployed. */
export function create(args: string[], cwd: string): string {
  if (!check(args, cwd)) return HELP;
  const {
    folder = '',
    queue,
    on: place = 'cloudflare',
    database: given,
    size = '1',
    plan = 'free',
    'when-full': whenFull = 'delete-oldest',
  } = parse(args);
  const database = given ?? 'd1';
  const target = resolve(cwd, folder);
  const name = basename(target);
  if (place !== 'cloudflare') {
    const kind = given ?? (place === 'docker' ? 'postgres' : 'sqlite');
    if (!isServerDatabase(kind)) throw new CreateError(`Unknown database ${kind}`);
    return place === 'docker'
      ? createServer('docker', folder, target, serverSettings('docker', kind, size, whenFull))
      : createServer('node', folder, target, serverSettings('node', kind, size, whenFull), kind);
  }
  if (!isDatabase(database)) throw new CreateError(`Unknown database ${database}`);
  const chosen = DATABASES[database];

  cpSync(join(TEMPLATE, 'base'), target, { recursive: true });
  if (queue) cpSync(join(TEMPLATE, 'queue'), target, { recursive: true, force: true });
  // npm leaves a real .gitignore out of published packages.
  renameSync(join(target, '_gitignore'), join(target, '.gitignore'));

  const values: Record<string, string> = {
    name,
    version: ownVersion(),
    // Has to differ from the other rate limits in the Cloudflare account.
    namespaceId: String(1_000_000 + Math.floor(Math.random() * 1_000_000_000)),
    prepare: chosen.prepare,
    local: chosen.local,
    password: chosen.files ? CHANGE_PASSWORD : '',
  };
  for (const file of TEXT_FILES) {
    const path = join(target, file);
    const text = readFileSync(path, 'utf8').replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`Unknown placeholder ${match} in ${file}`);
      return value;
    });
    // What a database has nothing to say about leaves a gap.
    writeFileSync(path, text.replace(/\n{3,}/g, '\n\n'));
  }

  const edit = (file: string, change: (text: string) => string) => {
    const path = join(target, file);
    writeFileSync(path, change(readFileSync(path, 'utf8')));
  };
  const bytes = database === 'd1' ? PLANS[plan] : grouped(Math.round(Number(size) * 1e9));
  edit('bugtrail.config.ts', (text) =>
    swap(
      text,
      [
        ['maxDatabaseBytes: 500_000_000', `maxDatabaseBytes: ${bytes}`],
        ["whenFull: 'delete-oldest'", `whenFull: '${whenFull}'`],
        ...(database === 'd1' ? [] : otherDatabase(text, chosen)),
      ],
      'bugtrail.config.ts',
    ),
  );
  if (database !== 'd1') {
    edit('wrangler.toml', (text) => {
      const start = text.indexOf('# "bugtrail deploy" creates the database');
      const end = text.indexOf('\n\n', start);
      const swapped = `${text.slice(0, start)}${chosen.wrangler}${text.slice(end)}`;
      const date = /^compatibility_date = .*$/m;
      return chosen.flags ? swapped.replace(date, `$&\n${chosen.flags}`) : swapped;
    });
  }
  for (const [file, text] of Object.entries(chosen.files ?? {})) {
    // Only for the person who runs this, where the system knows such a thing.
    writeFileSync(join(target, file), text, { mode: 0o600 });
  }

  edit('package.json', (text) => {
    type Packages = Record<string, string>;
    const manifest = JSON.parse(text) as { dependencies: Packages; devDependencies: Packages };
    const add = (group: 'dependencies' | 'devDependencies', packages: Packages = {}) => {
      // Without a version of its own, it is one of ours.
      const all = Object.entries(packages).map(([key, range]) => [
        key,
        range || `^${values.version}`,
      ]);
      const before = Object.entries(manifest[group]);
      manifest[group] = Object.fromEntries(
        [...before, ...all].sort(([a = ''], [b = '']) => (a > b ? 1 : -1)),
      );
    };
    if (database !== 'd1') delete manifest.dependencies['bugtrail-storage-d1'];
    add('dependencies', {
      ...chosen.dependencies,
      ...(queue && { 'bugtrail-queue-cloudflare': '' }),
    });
    add('devDependencies', chosen.devDependencies);
    return `${JSON.stringify(manifest, null, 2)}\n`;
  });

  return `Created ${target}

Next:
  cd ${folder}
  npm install${
    chosen.files
      ? `
  open the file .env, and put the address of your ${chosen.title} database in it`
      : ''
  }
  npx wrangler login
  npx bugtrail deploy

The README in that folder also shows how to try it on this computer first.`;
}

/** A project for a server: a few files, and the settings in .env. */
function createServer(
  place: 'docker' | 'node',
  folder: string,
  target: string,
  settings: string,
  database: keyof typeof SERVER_DATABASES = 'postgres',
): string {
  const chosen = SERVER_DATABASES[database];
  const version = ownVersion();
  cpSync(join(TEMPLATE, place), target, { recursive: true });
  renameSync(join(target, '_gitignore'), join(target, '.gitignore'));
  const values: Record<string, string> = {
    name: basename(target),
    version,
    prepare: chosen.prepare,
  };
  for (const file of readdirSync(target)) {
    const path = join(target, file);
    const text = readFileSync(path, 'utf8');
    writeFileSync(
      path,
      text.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match),
    );
  }
  // Only for the person who runs this, where the system knows such a thing.
  writeFileSync(join(target, '.env'), settings, { mode: 0o600 });
  if (place === 'docker') {
    return `Created ${target}

Next:
  cd ${folder}
  docker compose up -d
  docker compose exec bugtrail bugtrail user invite you@example.com --owner

The README in that folder shows how to put it on a domain with HTTPS.`;
  }
  const path = join(target, 'package.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as {
    dependencies: Record<string, string>;
  };
  for (const [name, range] of Object.entries(chosen.packages)) {
    manifest.dependencies[name] = range || `^${version}`;
  }
  manifest.dependencies = Object.fromEntries(
    Object.entries(manifest.dependencies).sort(([a], [b]) => (a > b ? 1 : -1)),
  );
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  return `Created ${target}

Next:
  cd ${folder}${chosen.address ? '' : '\n  open the file .env, and put the address of your database in it'}
  npm install
  npx bugtrail migrate
  npx bugtrail user invite you@example.com --owner
  npm start

The README in that folder shows how to run it on a real server.`;
}

const isSize = (text: string) => /^\d+(\.\d+)?$/.test(text) && Number(text) >= 0.05;
/** 1_000_000_000, as people write it in code. */
const grouped = (number: number) => String(number).replace(/\B(?=(\d{3})+$)/g, '_');

/** The lines of the config that are about D1, and those of another database in their place. */
function otherDatabase(text: string, chosen: (typeof DATABASES)['d1']): [string, string][] {
  const { imports, env, storage } = DATABASES.d1;
  // Hyperdrive has a type of Cloudflare's too, and Turso needs none.
  const types = chosen.flags ? 'Hyperdrive, ' : '';
  const names = text.includes('Queue, RateLimit') ? 'Queue, RateLimit' : 'RateLimit';
  return [
    [
      `import type { D1Database, ${names} }`,
      `${chosen.first ?? ''}import type { ${types}${names} }`,
    ],
    [`${imports[0]}\n`, `${chosen.imports.join('\n')}\n`],
    [env.join('\n'), chosen.env.join('\n')],
    [storage.join('\n'), chosen.storage.join('\n')],
    [
      '    // What D1 holds: 500_000_000 on the free plan, 10_000_000_000 on the paid plan.',
      '    // The most that errors may take in the database, in bytes.',
    ],
  ];
}

/** Fails when the template no longer has what it replaces. */
function swap(text: string, pairs: [string, string][], file: string): string {
  return pairs.reduce((result, [before, after]) => {
    if (!result.includes(before)) throw new Error(`The template of ${file} has no "${before}"`);
    return result.replace(before, () => after);
  }, text);
}

const CHANGE_PASSWORD = `To use another password or address for the database, change it in \`.env\` and run
\`npx bugtrail deploy\` again.`;

function parse(args: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        queue: { type: 'boolean', default: false },
        on: { type: 'string' },
        database: { type: 'string' },
        plan: { type: 'string' },
        size: { type: 'string' },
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
