import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { AddressError, type DatabaseSetting, databaseSettings } from 'bugtrail-runtime-node';
import type { unstable_readConfig } from 'wrangler';
import { CliError } from './error.js';
import { loadWrangler } from './load-wrangler.js';

/** The ID in a new project's wrangler.toml, until deploy creates the real database. */
export const PLACEHOLDER_ID = '00000000-0000-0000-0000-000000000000';
/** The same for the connection to a database outside Cloudflare. */
export const HYPERDRIVE_PLACEHOLDER = '0'.repeat(32);

/** The database binding that "init" adds. */
export const MOUNTED_BINDING = 'BUGTRAIL_DB';
export const MOUNTED_LIMITER = 'BUGTRAIL_LIMITER';

/** Where errors are stored. */
export type Database = {
  /** After the names of its settings in .env, such as "_SHOP". Empty for the main one. */
  suffix: string;
} & (
  | { kind: 'd1'; binding: string; name: string; id: string; localId: string | undefined }
  /** Postgres or MySQL: the address says which. */
  | { kind: 'server'; binding: string; id: string }
  | { kind: 'turso' }
  /** Of a server of your own, which reads the address from its environment. */
  | { kind: 'address'; setting: DatabaseSetting }
);

/** In wrangler.toml, for a database that needs no binding. */
const DATABASE_VAR = 'BUGTRAIL_DATABASE';

export interface ProjectConfig {
  path: string;
  name: string;
  accountId: string | undefined;
  compatibilityDate: string | undefined;
  /** The main one. */
  database: Database;
  /** Those that hold the errors of single projects, by name. */
  others: Map<string, Database>;
  /** Whether "init" added Bugtrail to an app's own Worker, so that the app decides how to deploy. */
  isMounted: boolean;
  /** Whether Bugtrail runs on a server here, and not on Cloudflare. */
  isServer: boolean;
  /** Every queue the Worker uses, dead-letter queues included. */
  queues: string[];
}

export function readProject(cwd: string): ProjectConfig {
  const path = ['wrangler.toml', 'wrangler.jsonc', 'wrangler.json']
    .map((file) => join(cwd, file))
    .find((file) => existsSync(file));
  if (!path) {
    const server = readServer(cwd);
    if (server) return server;
    throw new CliError(
      'No wrangler.toml here, and no BUGTRAIL_DATABASE_URL. Run this in your Bugtrail project folder.',
    );
  }

  const config = loadWrangler().unstable_readConfig({ config: path });
  const database = findDatabase(config, path);
  const isMounted =
    ('binding' in database && database.binding === MOUNTED_BINDING) ||
    ((config.ratelimits ?? []) as { name: string }[]).some(({ name }) => name === MOUNTED_LIMITER);
  const { producers = [], consumers = [] } = config.queues;
  const queues = [
    ...producers.map((producer) => producer.queue),
    ...consumers.flatMap((consumer) => [consumer.queue, consumer.dead_letter_queue]),
  ].filter((queue) => queue !== undefined);

  return {
    path,
    name: config.name ?? 'bugtrail',
    accountId: config.account_id,
    compatibilityDate: config.compatibility_date,
    database,
    others: findOthers(config, path, isMounted ? MOUNTED_BINDING : 'DB'),
    isMounted,
    isServer: false,
    queues: [...new Set(queues)],
  };
}

/** The environment of a server, with what the file .env adds to it. */
export function serverEnv(cwd: string): Record<string, string | undefined> {
  const path = join(cwd, '.env');
  return { ...(existsSync(path) && parseEnv(readFileSync(path, 'utf8'))), ...process.env };
}

function readServer(cwd: string): ProjectConfig | undefined {
  let settings: DatabaseSetting[];
  try {
    settings = databaseSettings(serverEnv(cwd));
  } catch (error) {
    throw error instanceof AddressError ? new CliError(error.message) : error;
  }
  const all = settings.map((setting): [string | null, Database] => [
    setting.name,
    {
      kind: 'address',
      suffix: setting.name === null ? '' : `_${setting.name.toUpperCase()}`,
      setting,
    },
  ]);
  const [main, ...others] = all;
  if (!main || main[0] !== null) return undefined;
  return {
    path: join(cwd, '.env'),
    name: 'bugtrail',
    accountId: undefined,
    compatibilityDate: undefined,
    database: main[1],
    others: new Map(others.map(([name, database]) => [name ?? '', database])),
    isMounted: false,
    isServer: true,
    queues: [],
  };
}

type Config = ReturnType<typeof unstable_readConfig>;

function toD1(database: Config['d1_databases'][number], path: string, suffix = ''): Database {
  if (!database.database_name) {
    throw new CliError(`The D1 database ${database.binding} in ${path} has no database_name.`);
  }
  return {
    kind: 'd1',
    suffix,
    binding: database.binding,
    name: database.database_name,
    id: database.database_id ?? PLACEHOLDER_ID,
    localId: database.preview_database_id,
  };
}

function toServer({ binding, id }: Config['hyperdrive'][number], suffix = ''): Database {
  return { kind: 'server', suffix, binding, id: id || HYPERDRIVE_PLACEHOLDER };
}

function findDatabase(config: Config, path: string): Database {
  const named = config.vars[DATABASE_VAR];
  if (named === 'turso') return { kind: 'turso', suffix: '' };
  if (named !== undefined) throw new CliError(`${DATABASE_VAR} in ${path} can only be "turso".`);
  // In an app that "init" added Bugtrail to, DB may well be the app's own.
  for (const binding of [MOUNTED_BINDING, 'DB']) {
    const own = config.d1_databases.find((d) => d.binding === binding);
    if (own) return toD1(own, path);
    const server = config.hyperdrive.find((h) => h.binding === binding);
    if (server) return toServer(server);
  }
  const [first] = config.d1_databases;
  if (first) return toD1(first, path);
  throw new CliError(`${path} has no database for Bugtrail.`);
}

/** DB_SHOP, or BUGTRAIL_DATABASE_SHOP = "turso", is the database that the settings call "shop". */
function findOthers(config: Config, path: string, main: string): Map<string, Database> {
  const suffixOf = (name: string, start: string) =>
    name.startsWith(`${start}_`) ? name.slice(start.length) : undefined;
  const found: Database[] = [];
  for (const database of config.d1_databases) {
    const suffix = suffixOf(database.binding, main);
    if (suffix) found.push(toD1(database, path, suffix));
  }
  for (const server of config.hyperdrive) {
    const suffix = suffixOf(server.binding, main);
    if (suffix) found.push(toServer(server, suffix));
  }
  for (const [name, value] of Object.entries(config.vars)) {
    const suffix = suffixOf(name, DATABASE_VAR);
    if (suffix && value === 'turso') found.push({ kind: 'turso', suffix });
  }
  return new Map(found.map((database) => [database.suffix.slice(1).toLowerCase(), database]));
}

/** A value that the person keeps in a file of the project, or sets where a script runs. */
export function readSetting(
  project: Pick<ProjectConfig, 'path'>,
  name: string,
  file: '.env' | '.dev.vars' = '.env',
): string | undefined {
  // What `npm run dev` reads from a file has to be what the commands use.
  const fromShell = file === '.env' ? process.env[name]?.trim() : undefined;
  if (fromShell) return fromShell;
  const path = join(dirname(project.path), file);
  if (!existsSync(path)) return undefined;
  return parseEnv(readFileSync(path, 'utf8'))[name]?.trim() || undefined;
}

/** Puts the ID of a new database in place of the zeros, in the part of its binding. */
export function writeDatabaseId(
  project: ProjectConfig,
  binding: string,
  id: string,
  placeholder = PLACEHOLDER_ID,
): void {
  const text = readFileSync(project.path, 'utf8');
  const at = text.search(new RegExp(`["']?\\bbinding["']?\\s*[=:]\\s*["']${binding}["']`));
  const start = at < 0 ? -1 : text.indexOf(placeholder, at);
  // The next binding has a placeholder of its own.
  const next = at < 0 ? -1 : text.slice(at + 1).search(/["']?\bbinding["']?\s*[=:]/);
  if (start < 0 || (next >= 0 && start > at + 1 + next)) {
    throw new CliError(
      `Could not write the ID of the database. Put "${id}" in place of the zeros below ${binding} in ${project.path}, then run this again.`,
    );
  }
  writeFileSync(
    project.path,
    `${text.slice(0, start)}${id}${text.slice(start + placeholder.length)}`,
  );
}

const SERVICE_FILE = 'bugtrail.json';

/** The deployed address, kept so that later commands can print ready-to-use code. */
export function readServiceUrl(cwd: string): string | undefined {
  const path = join(cwd, SERVICE_FILE);
  if (!existsSync(path)) return undefined;
  return (JSON.parse(readFileSync(path, 'utf8')) as { url?: string }).url;
}

export function writeServiceUrl(cwd: string, url: string): void {
  writeFileSync(join(cwd, SERVICE_FILE), `${JSON.stringify({ url }, null, 2)}\n`);
}
