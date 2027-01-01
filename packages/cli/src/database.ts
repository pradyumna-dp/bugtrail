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
    throw new CliError(
      project.isMounted
        ? `There is no database on Cloudflare yet. Run "npx wrangler d1 create ${project.database.name}" and put its ID in ${project.path}.`
        : 'There is no database on Cloudflare yet. Run "bugtrail deploy" first.',
    );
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

/**
 * Wrangler announces a remote connection, or secrets in `.dev.vars`, on stdout, which would break the
 * output of `--json`. Put back what was there, so that the wrangler that deploys still says what it does.
 */
function quietWrangler(): () => void {
  const before = process.env.WRANGLER_LOG;
  process.env.WRANGLER_LOG ??= 'warn';
  return () => {
    if (before === undefined) delete process.env.WRANGLER_LOG;
  };
}

async function connect(
  configPath: string,
  binding: string,
  statePath: string,
): Promise<OpenDatabase> {
  const restore = quietWrangler();
  try {
    const { env, dispose } = await getPlatformProxy<Record<string, D1Database>>({
      configPath,
      // Where `wrangler dev` keeps it. By default this would depend on the current folder.
      persist: { path: statePath },
    });
    const db = env[binding];
    if (!db) throw new CliError(`No D1 binding called ${binding} in ${configPath}`);
    return { db, close: () => dispose().finally(restore) };
  } catch (error) {
    restore();
    throw error;
  }
}
