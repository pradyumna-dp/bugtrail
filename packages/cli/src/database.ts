import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { routeStorage, type StorageAdapter } from 'bugtrail-core';
import {
  AddressError,
  type DatabaseSetting,
  openDatabase as openAddress,
} from 'bugtrail-runtime-node';
import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { migrate as migrateSqlite, sqliteStorage } from 'bugtrail-storage-sqlite';
import { tursoDatabase } from 'bugtrail-storage-sqlite/turso';
import { type Database, PLACEHOLDER_ID, type ProjectConfig, readSetting } from './config.js';
import { CliError } from './error.js';
import { loadWrangler } from './load-wrangler.js';
import { openServer, reach } from './server-database.js';

export interface OpenDatabase {
  storage: StorageAdapter;
  /** Applies missing migrations, and returns their names. */
  migrate(): Promise<{ applied: string[] }>;
  close(): Promise<void>;
}

/** Opens the database `wrangler dev` uses, or with `remote` the real one. */
export function openDatabase(project: ProjectConfig, remote: boolean): Promise<OpenDatabase> {
  const { database } = project;
  if (database.kind === 'address') return openSetting(database.setting);
  if (database.kind === 'turso') return openTurso(project, remote);
  return database.kind === 'server'
    ? openServer(project, remote)
    : openD1(project, database, remote);
}

/** The same database as the server here uses. */
async function openSetting({ address, token }: DatabaseSetting): Promise<OpenDatabase> {
  try {
    const opened = await openAddress(address, { token, maxConnections: 5 });
    await reach(
      address,
      // Fails only for a database that does not answer, and not for one without tables.
      () => opened.ping(),
      () => opened.close(),
    );
    return opened;
  } catch (error) {
    throw error instanceof AddressError ? new CliError(error.message) : error;
  }
}

const TURSO_URL = 'BUGTRAIL_TURSO_URL';
const TURSO_TOKEN = 'BUGTRAIL_TURSO_TOKEN';

/** The address and the token, from .env. The Worker gets them as secrets of the same name. */
export function tursoSecrets(project: ProjectConfig): Record<string, string> {
  const { urlName, tokenName } = tursoNames(project);
  const url = readSetting(project, urlName);
  if (!url) {
    throw new CliError(
      `Put the address of your database in the file .env, as:\n  ${urlName}=libsql://name-you.turso.io\nand its token as:\n  ${tokenName}=…`,
    );
  }
  const token = readSetting(project, tokenName);
  return { [urlName]: url, ...(token && { [tokenName]: token }) };
}

const tursoNames = ({ database: { suffix } }: ProjectConfig) => ({
  urlName: `${TURSO_URL}${suffix}`,
  tokenName: `${TURSO_TOKEN}${suffix}`,
});

async function openTurso(project: ProjectConfig, remote: boolean): Promise<OpenDatabase> {
  const { urlName, tokenName } = tursoNames(project);
  const local = {
    [urlName]: readSetting(project, urlName, '.dev.vars') ?? 'http://127.0.0.1:8080',
    [tokenName]: readSetting(project, tokenName, '.dev.vars'),
  };
  const settings = remote ? tursoSecrets(project) : local;
  const connect = () => {
    try {
      return tursoDatabase({ url: settings[urlName] ?? '', authToken: settings[tokenName] });
    } catch (error) {
      throw new CliError(`${urlName}: ${(error as Error).message}`);
    }
  };
  const db = connect();
  try {
    await db.prepare('SELECT 1').run();
  } catch (error) {
    throw new CliError(
      `Could not connect to the database: ${(error as Error).message}\n${
        remote
          ? `Check ${urlName} and ${tokenName} in .env.`
          : 'Start a local one with: turso dev --db-file local.db\nFor the real database, add --remote.'
      }`,
    );
  }
  return { storage: sqliteStorage(db), migrate: () => migrateSqlite(db), close: async () => {} };
}

async function openD1(
  project: ProjectConfig,
  database: Extract<Database, { kind: 'd1' }>,
  remote: boolean,
): Promise<OpenDatabase> {
  const folder = join(dirname(project.path), '.wrangler');
  const state = join(folder, 'state', 'v3');
  const { binding } = database;
  if (remote && database.id === PLACEHOLDER_ID) {
    throw new CliError(
      project.isMounted
        ? `There is no database on Cloudflare yet. Run "npx wrangler d1 create ${database.name}" and put its ID in ${project.path}.`
        : 'There is no database on Cloudflare yet. Run "bugtrail deploy" first.',
    );
  }
  // A config of its own, with only the database in it, so that nothing else is connected.
  const path = join(
    folder,
    `bugtrail-${remote ? 'remote' : 'local'}-${binding}-${process.pid}.json`,
  );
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
          database_name: database.name,
          database_id: database.id,
          // What "wrangler dev" goes by.
          ...(!remote && database.localId && { preview_database_id: database.localId }),
          remote,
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
    const { env, dispose } = await loadWrangler().getPlatformProxy<Record<string, D1Database>>({
      configPath,
      // Where `wrangler dev` keeps it. By default this would depend on the current folder.
      persist: { path: statePath },
    });
    const db = env[binding];
    if (!db) throw new CliError(`No D1 binding called ${binding} in ${configPath}`);
    return {
      storage: d1Storage(db),
      migrate: () => migrate(db),
      close: () => dispose().finally(restore),
    };
  } catch (error) {
    restore();
    throw error;
  }
}

/**
 * The storage of all databases together. The others are opened when a command needs them, so that one
 * that is away only stops what is about its own projects.
 */
export async function openAll(
  project: ProjectConfig,
  remote: boolean,
  open: typeof openDatabase,
): Promise<Pick<OpenDatabase, 'storage' | 'close'>> {
  const main = await open(project, remote);
  const opened: Promise<OpenDatabase>[] = [];
  const extra = [...project.others].map(([name, database]) => {
    let own: Promise<OpenDatabase> | undefined;
    const call = async (method: string, args: unknown[]) => {
      if (!own) {
        own = open({ ...project, database }, remote);
        opened.push(own);
      }
      const { storage } = await own;
      const work = storage[method as keyof StorageAdapter] as (...args: unknown[]) => unknown;
      return work.apply(storage, args);
    };
    const storage = new Proxy({} as StorageAdapter, {
      // With a method "then", it would pass for a promise, and JavaScript would wait for it.
      get: (_, method) =>
        typeof method === 'string' && method !== 'then'
          ? (...args: unknown[]) => call(method, args)
          : undefined,
    });
    return { name, storage };
  });
  return {
    storage: routeStorage(main.storage, extra, (error) => {
      const { cause } = error as Error;
      console.error(
        `Warning: ${(error as Error).message}. ${cause ? (cause as Error).message : ''}`,
      );
    }),
    async close() {
      const all = await Promise.allSettled(opened);
      for (const own of all) if (own.status === 'fulfilled') await own.value.close();
      await main.close();
    },
  };
}
