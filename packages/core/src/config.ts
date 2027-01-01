import { z } from 'zod';
import { type RoutedStorage, routeStorage } from './databases.js';
import type { FingerprintRule } from './fingerprint.js';
import type { QueueAdapter } from './queue.js';
import { memoryRateLimiter, type RateLimiter } from './rate-limit.js';
import type { ScrubRule } from './scrub.js';
import type { Connect } from './smtp.js';
import type { StorageAdapter } from './storage.js';

const positive = z.int().positive();

const limitsSchema = z.strictObject({
  /** Largest accepted request body. */
  maxBodyBytes: positive.default(256 * 1024),
  maxEventsPerBatch: positive.default(20),
  /**
   * The same two for OpenTelemetry, whose exporters send everything they have at once. The size is that
   * of the unpacked body.
   */
  maxOtlpBodyBytes: positive.default(4 * 1024 * 1024),
  maxOtlpErrorsPerBatch: positive.default(100),
  /** Largest single event after scrubbing. Cloudflare Queues allows 128 KB per message. */
  maxEventBytes: positive.max(120 * 1024).default(100 * 1024),
  /** Events each project may store per UTC day. More are dropped and counted. */
  maxEventsPerDay: positive.default(5000),
  /**
   * An event that matches a stored one from the last this many seconds, in everything but its ID
   * and time, is counted without storing it again. 0 stores every event.
   */
  repeatWindowSeconds: z.int().min(0).max(3600).default(60),
  /** Deeper stacks are cut, keeping the frames nearest the error. */
  maxStackFrames: positive.default(50),
  /** Longer messages and attribute values are cut. */
  maxTextLength: positive.max(16_384).default(4096),
  /**
   * The most the database can hold, in bytes. The health page warns at 80%. The default is what D1
   * allows on the free plan.
   */
  maxDatabaseBytes: positive.default(500_000_000),
  /**
   * What happens when the database is 90% of maxDatabaseBytes: `delete-oldest` has the hourly
   * cleanup delete the oldest events, and `refuse` turns new events away. Without it, nothing is
   * deleted or refused.
   */
  whenFull: z.enum(['delete-oldest', 'refuse']).optional(),
  /** Alerts each project may send an hour. The rest are summed up in one. */
  maxAlertsPerHour: positive.max(1000).default(10),
});

const retentionSchema = z
  .strictObject({
    /** Events are deleted this many days after they arrived. */
    eventDays: positive.default(30),
    /** Issues are deleted this many days after they were last seen. */
    issueDays: positive.default(90),
  })
  .refine((retention) => retention.issueDays >= retention.eventDays, {
    message: 'issueDays must not be shorter than eventDays',
  });

const isFunction = (value: unknown) => typeof value === 'function';

const alertsSchema = z.strictObject({
  /**
   * Encrypts the addresses and passwords of alert channels. Long and random, and never in the
   * database. On Workers, the secret BUGTRAIL_SECRET is used by itself.
   */
  encryptionSecret: z.string().min(32).optional(),
  /** Opens a connection to a mail server, for email alerts. Workers have one by themselves. */
  connect: z.custom<Connect>(isFunction, 'must be a function').optional(),
  /**
   * Lets alerts go to addresses without https and inside your own network. Every project admin can
   * then make this server send requests there.
   */
  allowPrivateAddresses: z.boolean().default(false),
});

const storageSchema = z.custom<StorageAdapter>(
  (value) => typeof (value as StorageAdapter | undefined)?.recordEvent === 'function',
  'must be a storage adapter, such as d1Storage(env.DB)',
);

/** What the name of a database may look like. It is also part of the names of bindings. */
export const DATABASE_NAME = /^(?!main$)[a-z][a-z0-9_]{0,29}$/;

const configSchema = z.strictObject({
  storage: storageSchema,
  /**
   * More databases, by name. A project is created in one of them or in `storage`, and stays there.
   * `storage` also holds everything that is not an error: projects, keys, people and settings.
   */
  databases: z
    .record(
      z
        .string()
        .regex(DATABASE_NAME, 'must be up to 30 lowercase letters, digits and _, and not "main"'),
      z.strictObject({
        storage: storageSchema,
        /** As in `limits`, for this database. Without them, those of `limits` apply. */
        maxDatabaseBytes: positive.optional(),
        whenFull: z.enum(['delete-oldest', 'refuse']).optional(),
      }),
    )
    .default({}),
  /** Without a queue, events are processed inline: by the same request, after its response. */
  queue: z
    .custom<QueueAdapter>(
      (value) => typeof (value as QueueAdapter | undefined)?.send === 'function',
      'must be a queue adapter, such as cloudflareQueue(env.EVENTS)',
    )
    .optional(),
  /** The path Bugtrail is mounted on in library mode, such as "/bugtrail". */
  basePath: z
    .string()
    .regex(/^(\/[^/?#]+)*$/, 'must be empty, or start with "/" and not end with one')
    .default(''),
  limits: limitsSchema.prefault({}),
  retention: retentionSchema.prefault({}),
  alerts: alertsSchema.prefault({}),
  /** Defaults to 100 events a minute per ingest key, counted in memory. */
  rateLimiter: z
    .custom<RateLimiter>(
      (value) => typeof (value as RateLimiter | undefined)?.take === 'function',
      'must be a rate limiter, such as memoryRateLimiter({ eventsPerMinute: 100 })',
    )
    .default(() => memoryRateLimiter({ eventsPerMinute: 100 })),
  scrubRules: z.array(z.custom<ScrubRule>(isFunction, 'must be a function')).default([]),
  fingerprintRules: z
    .array(z.custom<FingerprintRule>(isFunction, 'must be a function'))
    .default([]),
  /** Called when processing fails after the response was sent. Logs to the console by default. */
  onError: z
    .custom<(error: unknown) => void>(isFunction, 'must be a function')
    .default(() => (error: unknown) => console.error('[bugtrail]', error)),
});

export type BugtrailConfig = z.input<typeof configSchema>;

/** One database with its own space. The errors of one do not make another one full. */
export interface Database {
  /** Null for the main one. */
  name: string | null;
  storage: StorageAdapter;
  maxDatabaseBytes: number;
  whenFull: 'delete-oldest' | 'refuse' | undefined;
}

export interface ResolvedConfig extends Omit<z.output<typeof configSchema>, 'databases'> {
  /** Finds the right database by itself. */
  storage: RoutedStorage;
  /** Each one, for what has to be done in all of them. The main one is first. */
  databases: [Database, ...Database[]];
}
export type Limits = ResolvedConfig['limits'];

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export function resolveConfig(config: BugtrailConfig): ResolvedConfig {
  const result = configSchema.safeParse(config);
  if (result.success) return withDatabases(result.data);
  const problems = result.error.issues.map(
    (i) => `  ${i.path.join('.') || 'config'}: ${i.message}`,
  );
  throw new ConfigError(`Invalid Bugtrail config:\n${problems.join('\n')}`);
}

function withDatabases(config: z.output<typeof configSchema>): ResolvedConfig {
  const { databases, limits, onError, storage } = config;
  const extra = Object.entries(databases).map(([name, own]) => ({ name, ...own }));
  return {
    ...config,
    storage: routeStorage(storage, extra, onError),
    databases: [
      {
        name: null,
        storage,
        maxDatabaseBytes: limits.maxDatabaseBytes,
        whenFull: limits.whenFull,
      },
      ...extra.map(({ name, storage, maxDatabaseBytes, whenFull }) => ({
        name,
        storage,
        maxDatabaseBytes: maxDatabaseBytes ?? limits.maxDatabaseBytes,
        whenFull: whenFull ?? limits.whenFull,
      })),
    ],
  };
}
