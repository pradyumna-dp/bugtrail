/** The parts of a connection from `mysql2/promise` that Bugtrail uses. */
export interface MysqlConnection {
  query(sql: string): Promise<[unknown, ...unknown[]]>;
}

/** The parts of a pool from `mysql2/promise` that Bugtrail uses. */
export interface MysqlPool {
  getConnection(): Promise<MysqlConnection & { release(): void; destroy(): void }>;
}

/** The parts of a single connection from `mysql2/promise` that Bugtrail uses. */
export interface MysqlSingleConnection extends MysqlConnection {
  end(): Promise<void>;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface Written {
  /** Rows that an INSERT, UPDATE or DELETE touched. An upsert that updates counts as 2. */
  affectedRows: number;
  insertId: number;
}

export interface Queries {
  /** The rows that a statement returns. `?` stands for a value, or a list of them for IN. */
  rows<Row>(sql: string, values?: unknown[]): Promise<Row[]>;
  first<Row>(sql: string, values?: unknown[]): Promise<Row | null>;
  run(sql: string, values?: unknown[]): Promise<Written>;
}

export interface MysqlDatabase extends Queries {
  /** All of it happens or none does. It can run again after a conflict, so do nothing else in it. */
  transaction<T>(work: (queries: Queries) => Promise<T>): Promise<T>;
  /**
   * Calls a procedure that does its own transaction, starts another one, and leaves its answer there as
   * JSON in `@bugtrail_answer`. It can run again after a conflict.
   */
  call<Answer>(sql: string, values: unknown[]): Promise<Answer>;
  /** Uses one connection for several statements. */
  session<T>(work: (queries: Queries) => Promise<T>): Promise<T>;
}

/** Two transactions waited for each other. MySQL undid this one. */
const CONFLICT = 'ER_LOCK_DEADLOCK';
const MAX_TRIES = 5;

/**
 * Connects Bugtrail with the `mysql2` package. Pass a pool on a server. Where a connection cannot
 * outlive a request, such as in a Worker, pass a function that makes a new connection.
 */
export function mysqlDatabase(
  source: MysqlPool | (() => Promise<MysqlSingleConnection>),
): MysqlDatabase {
  const ignore = () => {};

  async function withConnection<T>(work: (connection: MysqlConnection) => Promise<T>): Promise<T> {
    if (typeof source === 'function') {
      const connection = await source();
      // Without a listener, losing the connection would end the process.
      connection.on('error', ignore);
      try {
        return await work(connection);
      } finally {
        await connection.end().catch(ignore);
      }
    }
    const connection = await source.getConnection();
    try {
      const result = await work(connection);
      connection.release();
      return result;
    } catch (error) {
      // An error of the server leaves the connection usable. Anything else may not.
      if (codeOf(error)?.startsWith('ER_')) connection.release();
      else connection.destroy();
      throw error;
    }
  }

  async function withRetries<T>(work: (connection: MysqlConnection) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await withConnection(work);
      } catch (error) {
        if (attempt >= MAX_TRIES || codeOf(error) !== CONFLICT) throw error;
        await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * attempt));
      }
    }
  }

  return {
    ...queriesOf((sql) => withRetries((connection) => send(connection, sql))),
    session: (work) => withConnection((c) => work(queriesOf((sql) => send(c, sql)))),
    call: <Answer>(sql: string, values: unknown[]) =>
      withRetries(async (connection) => {
        const { first, run } = queriesOf((statement) => send(connection, statement));
        // Hyperdrive gives a connection to others between two statements, except in a transaction.
        await run('START TRANSACTION');
        try {
          await run(sql, values);
          const row = await first<{ answer: string | null }>('SELECT @bugtrail_answer AS answer');
          await run('COMMIT');
          if (!row?.answer) throw new Error('The database did not say what it did');
          return JSON.parse(row.answer) as Answer;
        } catch (error) {
          await run('ROLLBACK').catch(ignore);
          throw error;
        }
      }),
    transaction: (work) =>
      withRetries(async (connection) => {
        // Every statement sees what others have finished by then, and locks no gaps between rows.
        await send(connection, 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await send(connection, 'START TRANSACTION');
        try {
          const result = await work(queriesOf((sql) => send(connection, sql)));
          await send(connection, 'COMMIT');
          return result;
        } catch (error) {
          // The first error says more than a failed rollback, which a lost connection causes.
          await send(connection, 'ROLLBACK').catch(ignore);
          throw error;
        }
      }),
  };
}

const send = async (connection: MysqlConnection, sql: string) => (await connection.query(sql))[0];

function queriesOf(query: (sql: string) => Promise<unknown>): Queries {
  const rows = async <Row>(sql: string, values?: unknown[]) =>
    (await query(fill(sql, values))) as Row[];
  return {
    rows,
    first: async <Row>(sql: string, values?: unknown[]) =>
      (await rows<Row>(sql, values))[0] ?? null,
    run: async (sql, values) => (await query(fill(sql, values))) as Written,
  };
}

/**
 * Puts the values in place of each `?`. Hyperdrive has no prepared statements for MySQL, so the values
 * have to be in the text. `mysql2` can do that too, but depends on a setting of the server to be safe.
 */
export function fill(sql: string, values: readonly unknown[] = []): string {
  let next = 0;
  const filled = sql.replace(/\?/g, () => {
    if (next >= values.length) throw new Error('A statement has fewer values than places for them');
    return literal(values[next++]);
  });
  if (next !== values.length) throw new Error('A statement has more values than places for them');
  return filled;
}

/**
 * Text in which every character means itself, whatever the settings of the server are: ASCII without
 * quotes, backslashes, and the "?" that stands for a value.
 */
const PLAIN = /^[ !#-&(->@-[\]-~]*$/;

function literal(value: unknown): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'string') {
    return PLAIN.test(value) ? `'${value}'` : `_utf8mb4 0x${hex(value)}`;
  }
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    // Nothing is equal to NULL, so an empty list finds nothing.
    return value.length > 0 ? value.map(literal).join(', ') : 'NULL';
  }
  throw new TypeError(`MySQL cannot store a value of the type ${typeof value}`);
}

const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));
function hex(text: string): string {
  let digits = '';
  for (const byte of new TextEncoder().encode(text)) digits += HEX[byte];
  return digits;
}

/** The name of an error, such as ER_DUP_ENTRY from the server, or ECONNRESET. */
export function codeOf(error: unknown): string | undefined {
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : undefined;
}

/**
 * JSON that MySQL can also read: with a replacement for half of an emoji, which is what is left when an
 * app cuts a text at a fixed length.
 */
export const toJson = (value: unknown): string =>
  JSON.stringify(value).replace(/\\(?:u[0-9a-f]{4}|.)/g, (written) =>
    /^\\ud[89a-f]/.test(written) ? '\ufffd' : written,
  );

/** Values of a tuple or a row for VALUES, each in brackets. */
export const tuples = (rows: readonly (readonly unknown[])[]): string =>
  rows.map((row) => `(${row.map(literal).join(', ')})`).join(', ');
