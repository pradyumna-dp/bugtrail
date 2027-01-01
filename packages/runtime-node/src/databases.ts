import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { StorageAdapter } from 'bugtrail-core';
import type { PostgresDatabase } from 'bugtrail-storage-postgres';

export type Engine = 'Postgres' | 'MySQL' | 'SQLite' | 'Turso';

export interface OpenDatabase {
  engine: Engine;
  storage: StorageAdapter;
  /** Applies missing migrations, and returns their names. */
  migrate(): Promise<{ applied: string[] }>;
  close(): Promise<void>;
  /** Fails when the database does not answer. */
  ping(): Promise<unknown>;
  /** For a queue in the same database. */
  postgres?: PostgresDatabase;
}

/** An address that cannot be used. The message never has the address in it, which holds a password. */
export class AddressError extends Error {
  override name = 'AddressError';
}

const ENGINES: Record<string, Engine> = {
  'postgres:': 'Postgres',
  'postgresql:': 'Postgres',
  'mysql:': 'MySQL',
  'sqlite:': 'SQLite',
  'libsql:': 'Turso',
  'https:': 'Turso',
  'http:': 'Turso',
};

const SQLITE = 'bugtrail-storage-sqlite';

const EXAMPLES = `  postgres://user:password@host:5432/database
  mysql://user:password@host:3306/database
  sqlite:/data/bugtrail.db
  libsql://name-you.turso.io
In the password, write @ : / # ? and % as %40 %3A %2F %23 %3F and %25.`;

export interface Address {
  engine: Engine;
  url: URL;
  /** For messages: without the password. */
  shown: string;
  isLocal: boolean;
}

/** Reads the address of a database. `name` is the setting it comes from, for the message. */
export function parseAddress(text: string, name: string): Address {
  let url: URL | undefined;
  try {
    url = new URL(text);
  } catch {
    // Said below, without the text.
  }
  const engine = url && ENGINES[url.protocol];
  const isComplete =
    engine === 'SQLite' ? text.length > 7 : engine === 'Turso' || (url?.pathname ?? '').length > 1;
  if (!url || !engine || !isComplete || (engine !== 'SQLite' && !url.hostname)) {
    throw new AddressError(
      `${name} is not the address of a database. It can look like:\n${EXAMPLES}`,
    );
  }
  return {
    engine,
    url,
    shown: engine === 'SQLite' ? text.slice(7) : `${url.hostname}${url.pathname}`,
    isLocal: /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname),
  };
}

/** What to give to `Pool` or `Client` from `pg`. */
export function postgresOptions({ url, isLocal }: Pick<Address, 'url' | 'isLocal'>) {
  const address = new URL(url);
  const mode = address.searchParams.get('sslmode');
  // These check the certificate today, and say with a long warning that they will not one day.
  if (mode && /^(prefer|require|verify-ca)$/.test(mode)) {
    address.searchParams.set('sslmode', 'verify-full');
  }
  // Without this, the password could go over the internet in the open. The address can decide otherwise.
  return { connectionString: address.href, ...(!isLocal && mode === null && { ssl: true }) };
}

/** What to give to `createPool` from `mysql2`. */
export function mysqlOptions({ url, isLocal }: Pick<Address, 'url' | 'isLocal'>) {
  const address = new URL(url);
  const wanted = address.searchParams.get('ssl');
  if (wanted === 'off') {
    address.searchParams.delete('ssl');
    return { uri: address.href, allowPublicKeyRetrieval: true };
  }
  if (wanted !== null) return { uri: address.href };
  return isLocal
    ? // Safe on this computer, where nobody is in between to pretend to be the server.
      { uri: address.href, allowPublicKeyRetrieval: true }
    : // Amazon signs the certificates of its databases itself, and mysql2 knows those.
      { uri: address.href, ssl: url.hostname.endsWith('.rds.amazonaws.com') ? 'Amazon RDS' : {} };
}

export interface OpenOptions {
  /** For Turso. */
  token?: string | undefined;
  /** For Postgres and MySQL. Default: 10. */
  maxConnections?: number;
}

/**
 * Connects to any database that Bugtrail can use. The packages of the others need not be installed.
 */
export async function openDatabase(
  address: Address,
  { token, maxConnections = 10 }: OpenOptions = {},
): Promise<OpenDatabase> {
  const { engine, url } = address;
  if (engine === 'Postgres') {
    const [{ migrate, postgresDatabase, postgresStorage }, { default: pg }] = await Promise.all([
      load<typeof import('bugtrail-storage-postgres')>(
        'bugtrail-storage-postgres',
        'bugtrail-storage-postgres pg',
      ),
      load<typeof import('pg')>('pg', 'bugtrail-storage-postgres pg'),
    ]);
    const pool = new pg.Pool({
      ...postgresOptions(address),
      max: maxConnections,
      connectionTimeoutMillis: 10_000,
    });
    const db = postgresDatabase(pool);
    return {
      engine,
      storage: postgresStorage(db),
      migrate: () => migrate(db),
      close: () => pool.end(),
      ping: () => db.run('SELECT 1'),
      postgres: db,
    };
  }
  if (engine === 'MySQL') {
    const [{ migrate, mysqlDatabase, mysqlStorage }, mysql] = await Promise.all([
      load<typeof import('bugtrail-storage-mysql')>(
        'bugtrail-storage-mysql',
        'bugtrail-storage-mysql mysql2',
      ),
      load<typeof import('mysql2/promise')>('mysql2/promise', 'bugtrail-storage-mysql mysql2'),
    ]);
    const pool = mysql.createPool({ ...mysqlOptions(address), connectionLimit: maxConnections });
    const db = mysqlDatabase(pool);
    return {
      engine,
      storage: mysqlStorage(db),
      migrate: () => migrate(db),
      close: () => pool.end(),
      ping: () => db.run('SELECT 1'),
    };
  }
  const { migrate, sqliteStorage } = await load<typeof import('bugtrail-storage-sqlite')>(
    SQLITE,
    SQLITE,
  );
  if (engine === 'Turso') {
    const { tursoDatabase } = await load<typeof import('bugtrail-storage-sqlite/turso')>(
      `${SQLITE}/turso`,
      SQLITE,
    );
    const db = tursoDatabase({ url: url.href, authToken: token });
    return {
      engine,
      storage: sqliteStorage(db),
      migrate: () => migrate(db),
      close: async () => {},
      ping: () => db.prepare('SELECT 1').run(),
    };
  }
  const { openSqliteFile } = await load<typeof import('bugtrail-storage-sqlite/file')>(
    `${SQLITE}/file`,
    SQLITE,
  );
  const db = openSqliteFile(address.shown);
  return {
    engine,
    storage: sqliteStorage(db),
    migrate: () => migrate(db),
    close: async () => db.close(),
    ping: () => db.prepare('SELECT 1').run(),
  };
}

/**
 * Loads a package that only some need: next to this one, or else from the project that runs it, because
 * not every package manager puts them where this one would find them.
 */
export async function load<T>(name: string, packages: string): Promise<T> {
  try {
    return (await import(name)) as T;
  } catch (error) {
    if ((error as { code?: string }).code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
  let path: string;
  try {
    path = createRequire(join(process.cwd(), 'package.json')).resolve(name);
  } catch {
    throw new AddressError(`This needs more packages. Run: npm install ${packages}`);
  }
  return (await import(pathToFileURL(path).href)) as T;
}
