import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { unstable_readConfig } from 'wrangler';
import { CliError } from './error.js';

/** The ID in a new project's wrangler.toml, until deploy creates the real database. */
export const PLACEHOLDER_ID = '00000000-0000-0000-0000-000000000000';
/** The same for the connection to a database outside Cloudflare. */
export const HYPERDRIVE_PLACEHOLDER = '0'.repeat(32);

/** The database binding that "init" adds. */
export const MOUNTED_BINDING = 'BUGTRAIL_DB';
export const MOUNTED_LIMITER = 'BUGTRAIL_LIMITER';

/** Where a project stores its errors. */
export type Database =
  | { kind: 'd1'; binding: string; name: string; id: string }
  /** Postgres or MySQL: the address says which. */
  | { kind: 'server'; binding: string; id: string }
  | { kind: 'turso' };

/** In wrangler.toml, for a database that needs no binding. */
const DATABASE_VAR = 'BUGTRAIL_DATABASE';

export interface ProjectConfig {
  path: string;
  name: string;
  accountId: string | undefined;
  compatibilityDate: string | undefined;
  database: Database;
  /** Whether "init" added Bugtrail to an app's own Worker, so that the app decides how to deploy. */
  isMounted: boolean;
  /** Every queue the Worker uses, dead-letter queues included. */
  queues: string[];
}

export function readProject(cwd: string): ProjectConfig {
  const path = ['wrangler.toml', 'wrangler.jsonc', 'wrangler.json']
    .map((file) => join(cwd, file))
    .find((file) => existsSync(file));
  if (!path) throw new CliError('No wrangler.toml here. Run this in your Bugtrail project folder.');

  const config = unstable_readConfig({ config: path });
  const database = findDatabase(config, path);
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
    isMounted:
      ('binding' in database && database.binding === MOUNTED_BINDING) ||
      ((config.ratelimits ?? []) as { name: string }[]).some(
        ({ name }) => name === MOUNTED_LIMITER,
      ),
    queues: [...new Set(queues)],
  };
}

function findDatabase(config: ReturnType<typeof unstable_readConfig>, path: string): Database {
  const d1 = (binding: string) => config.d1_databases.find((d) => d.binding === binding);
  const server = (binding: string) => config.hyperdrive.find((h) => h.binding === binding);
  const toD1 = (database: (typeof config.d1_databases)[number]): Database => {
    if (!database.database_name) {
      throw new CliError(`The D1 database ${database.binding} in ${path} has no database_name.`);
    }
    return {
      kind: 'd1',
      binding: database.binding,
      name: database.database_name,
      id: database.database_id ?? PLACEHOLDER_ID,
    };
  };
  const named = config.vars[DATABASE_VAR];
  if (named === 'turso') return { kind: 'turso' };
  if (named !== undefined) throw new CliError(`${DATABASE_VAR} in ${path} can only be "turso".`);
  // In an app that "init" added Bugtrail to, DB may well be the app's own.
  for (const binding of [MOUNTED_BINDING, 'DB']) {
    const own = d1(binding);
    if (own) return toD1(own);
    const connection = server(binding);
    if (connection) return { kind: 'server', binding, id: connection.id || HYPERDRIVE_PLACEHOLDER };
  }
  const [first] = config.d1_databases;
  if (first) return toD1(first);
  throw new CliError(`${path} has no database for Bugtrail.`);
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

export function writeDatabaseId(
  project: ProjectConfig,
  id: string,
  placeholder = PLACEHOLDER_ID,
): void {
  const text = readFileSync(project.path, 'utf8');
  if (text.split(placeholder).length !== 2) {
    throw new CliError(
      `Could not write the database ID. Set ${placeholder === PLACEHOLDER_ID ? 'database_id' : 'the id of hyperdrive'} = "${id}" in ${project.path} yourself, then run this again.`,
    );
  }
  writeFileSync(project.path, text.replace(placeholder, id));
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
