import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type BugtrailConfig,
  type ConsumableQueue,
  DATABASE_NAME,
  memoryRateLimiter,
} from 'bugtrail-core';
import {
  type Address,
  AddressError,
  load,
  type OpenDatabase,
  openDatabase,
  parseAddress,
} from './databases.js';
import { connectMail } from './mail.js';
import type { Role, ServeOptions } from './serve.js';

type Env = Record<string, string | undefined>;

/** Where a database is, and the name its projects know it by. Null is the main one. */
export interface DatabaseSetting {
  name: string | null;
  address: Address;
  token: string | undefined;
}

const ADDRESS = 'BUGTRAIL_DATABASE_URL';

/** An empty value, as Docker Compose passes on for what is not set, counts as none. */
const read = (env: Env, name: string) => env[name]?.trim() || undefined;

/** Every database that the environment names, the main one first. */
export function databaseSettings(env: Env): DatabaseSetting[] {
  const names = Object.keys(env).filter((name) => name.startsWith(ADDRESS) && read(env, name));
  const settings = names.map((variable): DatabaseSetting => {
    const suffix = variable.slice(ADDRESS.length);
    const name = suffix ? suffix.slice(1).toLowerCase() : null;
    if (name !== null && !(suffix.startsWith('_') && DATABASE_NAME.test(name))) {
      throw new AddressError(`${variable}: "${name}" cannot be the name of a database.`);
    }
    return {
      name,
      address: parseAddress(read(env, variable) ?? '', variable),
      token: read(env, `BUGTRAIL_DATABASE_TOKEN${suffix}`),
    };
  });
  return settings.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
}

export interface Settings {
  config: BugtrailConfig;
  serve: ServeOptions;
  databases: (OpenDatabase & { name: string | null })[];
  /** Whether to add what is missing to the databases before the start. */
  migrates: boolean;
  /** Ends the connections to the databases and the queue. */
  close(): Promise<void>;
}

/** What a file named in BUGTRAIL_CONFIG exports as its default: it can change any setting. */
export type ChangeConfig = (config: BugtrailConfig) => BugtrailConfig | Promise<BugtrailConfig>;

/** Everything a server needs, from environment variables. docs/server.md lists them. */
export async function settingsFrom(env: Env, cwd = process.cwd()): Promise<Settings> {
  const number = (name: string, { min = 1, whole = true } = {}) => {
    const text = read(env, name);
    if (text === undefined) return undefined;
    const value = Number(text);
    if (!Number.isFinite(value) || value < min || (whole && !Number.isInteger(value))) {
      throw new AddressError(`${name} has to be a ${whole ? 'whole ' : ''}number from ${min} up.`);
    }
    return value;
  };
  const choice = <T extends string>(name: string, choices: readonly T[]) => {
    const text = read(env, name);
    if (text === undefined) return undefined;
    if (!choices.includes(text as T)) {
      throw new AddressError(`${name} has to be one of: ${choices.join(', ')}.`);
    }
    return text as T;
  };
  /** The size and what happens at the end of it, for one database. */
  const room = (name: string | null) => {
    const suffix = name === null ? '' : `_${name.toUpperCase()}`;
    const size = number(`BUGTRAIL_MAX_DATABASE_GB${suffix}`, { min: 0.05, whole: false });
    const whenFull = choice(`BUGTRAIL_WHEN_FULL${suffix}`, ['delete-oldest', 'refuse'] as const);
    return {
      ...(size !== undefined && { maxDatabaseBytes: Math.round(size * 1e9) }),
      ...(whenFull && { whenFull }),
    };
  };

  const named = databaseSettings(env);
  if (named[0]?.name !== null) {
    throw new AddressError(
      `Set ${ADDRESS} to the address of your database, such as sqlite:./bugtrail.db`,
    );
  }
  const limits = {
    ...room(null),
    ...optional('maxEventsPerDay', number('BUGTRAIL_MAX_EVENTS_PER_DAY')),
  };
  const retention = {
    ...optional('eventDays', number('BUGTRAIL_EVENT_DAYS')),
    ...optional('issueDays', number('BUGTRAIL_ISSUE_DAYS')),
  };
  const eventsPerMinute = number('BUGTRAIL_EVENTS_PER_MINUTE') ?? 100;
  const encryptionSecret = read(env, 'BUGTRAIL_SECRET');
  const extra = new Map(named.slice(1).map(({ name }) => [name ?? '', room(name)]));
  const publicUrl = read(env, 'BUGTRAIL_URL');
  if (publicUrl && !/^https?:\/\/[^/?#]+\/?$/.test(publicUrl)) {
    throw new AddressError('BUGTRAIL_URL has to look like https://errors.example.com');
  }
  const role = choice('BUGTRAIL_ROLE', ['all', 'ingest', 'worker'] as const satisfies Role[]);
  const port = number('PORT', { min: 0 });
  const trustedProxies = number('BUGTRAIL_TRUSTED_PROXIES', { min: 0 });
  const migrates = choice('BUGTRAIL_MIGRATE', ['true', 'false'] as const) === 'true';
  const wantedQueue = read(env, 'BUGTRAIL_QUEUE');

  const databases: Settings['databases'] = [];
  const closers: (() => void)[] = [];
  const close = async () => {
    for (const end of closers) end();
    await Promise.allSettled(databases.map((database) => database.close()));
  };
  try {
    for (const { name, address, token } of named) {
      databases.push({ name, ...(await openDatabase(address, { token })) });
    }
    const [main, ...others] = databases as [OpenDatabase, ...Settings['databases']];
    const { queue, close: closeQueue } = await openQueue(wantedQueue, main);
    if (closeQueue) closers.push(closeQueue);
    let config: BugtrailConfig = {
      storage: main.storage,
      databases: Object.fromEntries(
        others.map(({ name, storage }) => [name, { storage, ...extra.get(name ?? '') }]),
      ),
      ...(queue && { queue }),
      limits,
      retention,
      rateLimiter: memoryRateLimiter({ eventsPerMinute }),
      alerts: { connect: connectMail, ...(encryptionSecret && { encryptionSecret }) },
    };
    const file = read(env, 'BUGTRAIL_CONFIG');
    if (file) config = await changed(config, resolve(cwd, file));
    return {
      config,
      databases,
      migrates,
      close,
      serve: {
        ...(port !== undefined && { port }),
        ...(read(env, 'HOST') && { host: read(env, 'HOST') as string }),
        ...(role && { role }),
        ...(publicUrl && { publicUrl }),
        ...(trustedProxies !== undefined && { trustedProxies }),
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

const optional = <K extends string>(key: K, value: number | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: number };

/** By default a queue in Postgres where that is the database, because it costs nothing extra. */
async function openQueue(
  wanted: string | undefined,
  main: OpenDatabase,
): Promise<{ queue?: ConsumableQueue; close?: () => void }> {
  const kind = wanted ?? (main.postgres ? 'postgres' : 'none');
  if (kind === 'none') return {};
  if (/^(?:redis|valkey)s?:/.test(kind)) {
    const name = 'bugtrail-queue-redis';
    const { redisQueue } = await load<typeof import('bugtrail-queue-redis')>(name, name);
    try {
      const queue = redisQueue(kind);
      return { queue, close: () => queue.close() };
    } catch (error) {
      // Its message does not have the address in it.
      throw new AddressError(`BUGTRAIL_QUEUE: ${(error as Error).message}`);
    }
  }
  const region = /^https:\/\/sqs\.([a-z\d-]+)\.amazonaws\.com(?:\.cn)?\//.exec(kind)?.[1];
  if (region) {
    const [name, client] = ['bugtrail-queue-sqs', '@aws-sdk/client-sqs'];
    const packages = `${name} ${client}`;
    const { sqsQueue } = await load<typeof import('bugtrail-queue-sqs')>(name, packages);
    type Client = Parameters<typeof sqsQueue>[0];
    // By name only, because few need it and it is large.
    const { SQS } = await load<{ SQS: new (options: object) => Client }>(client, packages);
    return { queue: sqsQueue(new SQS({ region }), kind) };
  }
  if (kind !== 'postgres') {
    throw new AddressError(
      'BUGTRAIL_QUEUE has to be postgres, none, or the address of Redis, Valkey or an SQS queue.',
    );
  }
  if (!main.postgres) {
    throw new AddressError('BUGTRAIL_QUEUE=postgres needs Postgres as the main database.');
  }
  const { postgresQueue } = await load<typeof import('bugtrail-queue-postgres')>(
    'bugtrail-queue-postgres',
    'bugtrail-queue-postgres',
  );
  return { queue: postgresQueue(main.postgres) };
}

async function changed(config: BugtrailConfig, path: string): Promise<BugtrailConfig> {
  const file = (await import(pathToFileURL(path).href)) as { default?: ChangeConfig };
  if (typeof file.default !== 'function') {
    throw new AddressError(`${path} has to export a function that returns the config, as default.`);
  }
  return file.default(config);
}

/** For BUGTRAIL_SECRET. */
export const newSecret = () => `${randomUUID()}${randomUUID()}`.replaceAll('-', '');
