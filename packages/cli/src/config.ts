import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unstable_readConfig } from 'wrangler';
import { CliError } from './error.js';

/** The ID in a new project's wrangler.toml, until deploy creates the real database. */
export const PLACEHOLDER_ID = '00000000-0000-0000-0000-000000000000';

/** The database binding that "init" adds. */
export const MOUNTED_BINDING = 'BUGTRAIL_DB';

export interface ProjectConfig {
  path: string;
  name: string;
  accountId: string | undefined;
  compatibilityDate: string | undefined;
  database: { binding: string; name: string; id: string };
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
  const databases = config.d1_databases;
  // In an app that "init" added Bugtrail to, DB may well be the app's own.
  const database =
    databases.find((d) => d.binding === MOUNTED_BINDING) ??
    databases.find((d) => d.binding === 'DB') ??
    databases[0];
  if (!database?.database_name) {
    throw new CliError(`${path} has no D1 database with a database_name.`);
  }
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
    database: {
      binding: database.binding,
      name: database.database_name,
      id: database.database_id ?? PLACEHOLDER_ID,
    },
    isMounted: database.binding === MOUNTED_BINDING,
    queues: [...new Set(queues)],
  };
}

export function writeDatabaseId(project: ProjectConfig, id: string): void {
  const text = readFileSync(project.path, 'utf8');
  if (text.split(PLACEHOLDER_ID).length !== 2) {
    throw new CliError(
      `Could not write the database ID. Set database_id = "${id}" in ${project.path} yourself, then run this again.`,
    );
  }
  writeFileSync(project.path, text.replace(PLACEHOLDER_ID, id));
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
