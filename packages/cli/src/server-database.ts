import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ConnectionOptions } from 'mysql2/promise';
import { type ProjectConfig, readSetting } from './config.js';
import type { OpenDatabase } from './database.js';
import { CliError } from './error.js';

export const ADDRESS = 'BUGTRAIL_DATABASE_URL';
const LOCAL_ADDRESS = 'CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_';

export interface ServerAddress {
  /** With the password. */
  url: URL;
  engine: 'Postgres' | 'MySQL';
  /** For messages: without the password. */
  shown: string;
  isLocal: boolean;
}

/** Where the database is, from .env. It is never printed, because it holds the password. */
export function serverAddress(project: ProjectConfig, remote: boolean): ServerAddress {
  const { database } = project;
  const binding = database.kind === 'server' ? database.binding : '';
  const name = remote ? `${ADDRESS}${database.suffix}` : `${LOCAL_ADDRESS}${binding}`;
  const text = readSetting(project, name);
  if (!text) {
    throw new CliError(
      remote
        ? `Put the address of your database in the file .env, as:\n  ${name}=postgres://user:password@host:5432/database`
        : `To use Bugtrail on this computer, it needs a database here too. Put its address in the file .env, as:\n  ${name}=postgres://user:password@localhost:5432/bugtrail\nFor the real database, add --remote.`,
    );
  }
  let url: URL | undefined;
  try {
    url = new URL(text);
  } catch {
    // Said below, without the text.
  }
  const engine = { 'postgres:': 'Postgres', 'postgresql:': 'Postgres', 'mysql:': 'MySQL' } as const;
  const scheme = url?.protocol as keyof typeof engine | undefined;
  if (!url?.hostname || !scheme || !Object.hasOwn(engine, scheme) || url.pathname.length < 2) {
    throw new CliError(
      `${name} is not an address of a database. It looks like postgres://user:password@host:5432/database, or the same with mysql. In the password, write @ : / # ? and % as %40 %3A %2F %23 %3F and %25.`,
    );
  }
  return {
    url,
    engine: engine[scheme],
    shown: `${url.hostname}${url.pathname}`,
    isLocal: /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname),
  };
}

/** Connects from this computer, not through Hyperdrive, which only Workers can use. */
export async function openServer(project: ProjectConfig, remote: boolean): Promise<OpenDatabase> {
  const address = serverAddress(project, remote);
  return address.engine === 'Postgres'
    ? openPostgres(project, address)
    : openMysql(project, address);
}

async function openPostgres(project: ProjectConfig, address: ServerAddress) {
  const [{ migrate, postgresDatabase, postgresStorage }, { default: pg }] = await Promise.all([
    load<typeof import('bugtrail-storage-postgres')>(project, 'bugtrail-storage-postgres', address),
    load<typeof import('pg')>(project, 'pg', address),
  ]);
  const { url, isLocal } = address;
  // Without this, the password could go over the internet in the open. The address can decide otherwise.
  const ssl = isLocal || url.searchParams.has('sslmode') ? {} : { ssl: true };
  // These check the certificate today, and say with a long warning that they will not one day.
  if (/^(prefer|require|verify-ca)$/.test(url.searchParams.get('sslmode') ?? '')) {
    url.searchParams.set('sslmode', 'verify-full');
  }
  const pool = new pg.Pool({ connectionString: url.href, max: 5, ...ssl });
  const db = postgresDatabase(pool);
  await reach(
    address,
    () => db.run('SELECT 1'),
    () => pool.end(),
  );
  return { storage: postgresStorage(db), migrate: () => migrate(db), close: () => pool.end() };
}

async function openMysql(project: ProjectConfig, address: ServerAddress) {
  const [{ migrate, mysqlDatabase, mysqlStorage }, mysql] = await Promise.all([
    load<typeof import('bugtrail-storage-mysql')>(project, 'bugtrail-storage-mysql', address),
    load<typeof import('mysql2/promise')>(project, 'mysql2/promise', address),
  ]);
  const { url, isLocal } = address;
  const options: ConnectionOptions = url.searchParams.has('ssl')
    ? {}
    : isLocal
      ? // Safe on this computer, where nobody is in between to pretend to be the server.
        { allowPublicKeyRetrieval: true }
      : // Amazon signs the certificates of its databases itself, and mysql2 knows those.
        { ssl: url.hostname.endsWith('.rds.amazonaws.com') ? 'Amazon RDS' : {} };
  const pool = mysql.createPool({ uri: url.href, connectionLimit: 5, ...options });
  const db = mysqlDatabase(pool);
  await reach(
    address,
    () => db.run('SELECT 1'),
    () => pool.end(),
  );
  return { storage: mysqlStorage(db), migrate: () => migrate(db), close: () => pool.end() };
}

/** Fails here, with what to look at, and not somewhere inside a command. */
async function reach(
  { engine, shown }: ServerAddress,
  ask: () => Promise<unknown>,
  close: () => Promise<void>,
): Promise<void> {
  try {
    await ask();
  } catch (error) {
    await close().catch(() => {});
    // Several addresses were tried, such as IPv4 and IPv6: this error has only a code.
    const { message, code } = error as Error & { code?: string };
    throw new CliError(
      `Could not connect to the ${engine} database at ${shown}: ${message || code}\nCheck its address in .env, and that it lets this computer connect.`,
    );
  }
}

/** The project's own packages, so that only those who use such a database install them. */
async function load<T>(
  { path }: ProjectConfig,
  name: string,
  { engine }: ServerAddress,
): Promise<T> {
  let file: string;
  try {
    file = createRequire(join(dirname(path), 'package.json')).resolve(name);
  } catch {
    const packages =
      engine === 'Postgres' ? 'bugtrail-storage-postgres pg' : 'bugtrail-storage-mysql mysql2';
    throw new CliError(`A ${engine} database needs these packages:\n  npm install ${packages}`);
  }
  return (await import(pathToFileURL(file).href)) as T;
}
