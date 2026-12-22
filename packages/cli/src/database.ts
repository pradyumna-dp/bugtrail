import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { getPlatformProxy } from 'wrangler';
import { PLACEHOLDER_ID, type ProjectConfig } from './config.js';
import { CliError } from './error.js';

export interface OpenDatabase {
  db: D1Database;
  close(): Promise<void>;
}

/** Opens the database `wrangler dev` uses, or with `remote` the real one on Cloudflare. */
export async function openDatabase(project: ProjectConfig, remote: boolean): Promise<OpenDatabase> {
  const folder = join(dirname(project.path), '.wrangler');
  const state = join(folder, 'state', 'v3');
  const { binding } = project.database;
  if (!remote) return connect(project.path, binding, state);

  if (project.database.id === PLACEHOLDER_ID) {
    throw new CliError('There is no database on Cloudflare yet. Run "bugtrail deploy" first.');
  }
  // A config of its own, with only the database in it, so that nothing else is connected.
  const path = join(folder, `bugtrail-remote-${process.pid}.json`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      name: project.name,
      account_id: project.accountId,
      compatibility_date: project.compatibilityDate,
      d1_databases: [
        {
          binding,
          database_name: project.database.name,
          database_id: project.database.id,
          remote: true,
        },
      ],
    }),
  );
  try {
    return await connect(path, binding, state);
  } finally {
    rmSync(path, { force: true });
  }
}

async function connect(
  configPath: string,
  binding: string,
  statePath: string,
): Promise<OpenDatabase> {
  const { env, dispose } = await getPlatformProxy<Record<string, D1Database>>({
    configPath,
    // Where `wrangler dev` keeps it. By default this would depend on the current folder.
    persist: { path: statePath },
  });
  const db = env[binding];
  if (!db) throw new CliError(`No D1 binding called ${binding} in ${configPath}`);
  return { db, close: dispose };
}
