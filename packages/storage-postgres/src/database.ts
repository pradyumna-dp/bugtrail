/** The parts of a `pg` client that Bugtrail uses. */
export interface PostgresClient {
  query(config: {
    text: string;
    values?: unknown[];
    types: { getTypeParser(oid: number): (value: string) => unknown };
  }): Promise<unknown>;
}

/** The parts of a `Pool` from `pg` that Bugtrail uses. */
export interface PostgresPool {
  connect(): Promise<PostgresClient & { release(error?: Error | boolean): void }>;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

/** The parts of a new `Client` from `pg` that Bugtrail uses. */
export interface PostgresSingleClient extends PostgresClient {
  connect(): Promise<unknown>;
  end(): Promise<void>;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface Queries {
  /** The rows that a statement returns. */
  rows<Row>(sql: string, values?: unknown[]): Promise<Row[]>;
  first<Row>(sql: string, values?: unknown[]): Promise<Row | null>;
  /** How many rows an INSERT, UPDATE or DELETE touched. */
  run(sql: string, values?: unknown[]): Promise<number>;
}

export interface PostgresDatabase extends Queries {
  /** All of it happens or none does. It can run again after a conflict, so do nothing else in it. */
  transaction<T>(work: (queries: Queries) => Promise<T>): Promise<T>;
}

/** Two transactions waited for each other, or changed the same row. Postgres undid this one. */
const CONFLICTS = new Set(['40001', '40P01']);
const MAX_TRIES = 4;

/** Numbers of the column types whose text is not the value itself. */
const TYPES = new Map<number, (value: string) => unknown>([
  [16, (value) => value === 't'],
  // bigint, smallint, integer, real, double precision and numeric. Nothing here passes 2^53.
  ...[20, 21, 23, 700, 701, 1700].map((oid) => [oid, Number] as const),
  // json and jsonb
  ...[114, 3802].map((oid) => [oid, (value: string) => JSON.parse(value) as unknown] as const),
]);
/** Given with each query, because changing the parsers of `pg` would change them for the whole app. */
const types = { getTypeParser: (oid: number) => TYPES.get(oid) ?? ((value: string) => value) };

/**
 * Connects Bugtrail with the `pg` package. Pass a `Pool` on a server. Where a connection cannot outlive
 * a request, such as in a Worker, pass a function that makes a new `Client`.
 */
export function postgresDatabase(
  source: PostgresPool | (() => PostgresSingleClient),
): PostgresDatabase {
  // Without a listener, losing an idle connection would end the process.
  const ignore = () => {};
  if (typeof source !== 'function') source.on('error', ignore);

  async function withClient<T>(work: (client: PostgresClient) => Promise<T>): Promise<T> {
    if (typeof source !== 'function') {
      const client = await source.connect();
      let failure: Error | undefined;
      try {
        return await work(client);
      } catch (error) {
        // A server error leaves the connection usable. Anything else may not.
        if (!codeOf(error)) failure = error as Error;
        throw error;
      } finally {
        client.release(failure);
      }
    }
    const client = source();
    client.on('error', ignore);
    await client.connect();
    try {
      return await work(client);
    } finally {
      await client.end().catch(ignore);
    }
  }

  async function withRetries<T>(work: (client: PostgresClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await withClient(work);
      } catch (error) {
        if (attempt >= MAX_TRIES || !CONFLICTS.has(codeOf(error) ?? '')) throw error;
        await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * attempt));
      }
    }
  }

  return {
    ...queriesOf((sql, values) => withRetries((client) => send(client, sql, values))),
    transaction: (work) =>
      withRetries(async (client) => {
        await send(client, 'BEGIN');
        try {
          const result = await work(queriesOf((sql, values) => send(client, sql, values)));
          await send(client, 'COMMIT');
          return result;
        } catch (error) {
          // The first error says more than a failed rollback, which a lost connection causes.
          await send(client, 'ROLLBACK').catch(ignore);
          throw error;
        }
      }),
  };
}

interface Result {
  rows: unknown[];
  rowCount: number | null;
}

async function send(client: PostgresClient, text: string, values?: unknown[]): Promise<Result> {
  const clean = values?.map((value) => (typeof value === 'string' ? withoutNul(value) : value));
  return (await client.query({ text, ...(clean && { values: clean }), types })) as Result;
}

function queriesOf(query: (sql: string, values?: unknown[]) => Promise<Result>): Queries {
  return {
    rows: async <Row>(sql: string, values?: unknown[]) => (await query(sql, values)).rows as Row[],
    first: async <Row>(sql: string, values?: unknown[]) =>
      ((await query(sql, values)).rows[0] as Row | undefined) ?? null,
    run: async (sql, values) => (await query(sql, values)).rowCount ?? 0,
  };
}

/** The code of an error that the server sent, such as 23505. */
function codeOf(error: unknown): string | undefined {
  const { code } = error as { code?: unknown };
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

/** Postgres cannot store this character in any text, and would refuse the whole event. */
const withoutNul = (text: string) => (text.includes('\0') ? text.replaceAll('\0', '') : text);

/**
 * JSON that Postgres can also read: without the character above, and with a replacement for half of
 * an emoji, which is what is left when an app cuts a text at a fixed length.
 */
export function toJson(value: unknown): string {
  return JSON.stringify(value).replace(/\\(?:u[0-9a-f]{4}|.)/g, (written) => {
    if (written === '\\u0000') return '';
    return /^\\ud[89a-f]/.test(written) ? '\ufffd' : written;
  });
}
