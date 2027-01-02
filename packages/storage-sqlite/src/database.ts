/** What a statement gives back, in the shape that Cloudflare D1 uses. */
export interface SqliteResult<Row = unknown> {
  results: Row[];
  meta: {
    /** Rows that an INSERT, UPDATE or DELETE touched. */
    changes: number;
    /** Bytes in use after the statement. D1 always has it; others answer `size()` instead. */
    size_after?: number;
  };
}

export interface SqliteStatement {
  /** Values for `?` in order, or for `?1`, `?2` and so on. */
  bind(...values: unknown[]): SqliteStatement;
  run<Row = Record<string, unknown>>(): Promise<SqliteResult<Row>>;
  all<Row = Record<string, unknown>>(): Promise<SqliteResult<Row>>;
  first<Row = Record<string, unknown>>(): Promise<Row | null>;
}

/**
 * A connection to a SQLite database. A Cloudflare D1 database is one as it is; `openSqliteFile` and
 * `tursoDatabase` make one for the others.
 */
export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  /** Runs all statements in one transaction: if one fails, none of them happened. */
  batch<Row = unknown>(statements: SqliteStatement[]): Promise<SqliteResult<Row>[]>;
  /** Bytes in use, or null when the database does not say. */
  size?(): Promise<number | null>;
}

/** Bytes in use. Pages that SQLite keeps for later, after a delete, do not count. */
export const SIZE_QUERY = `SELECT (p.page_count - f.freelist_count) * s.page_size AS size
  FROM pragma_page_count p, pragma_freelist_count f, pragma_page_size s`;

/** The values a statement can be bound to. */
export type SqliteValue = string | number | null;

export function checkValues(values: readonly unknown[]): SqliteValue[] {
  return values.map((value) => {
    if (value === null || typeof value === 'string' || typeof value === 'number') return value;
    throw new TypeError(`SQLite cannot store a value of the type ${typeof value}`);
  });
}

/** Makes a database from the one thing that differs: how a list of statements is run. */
export function databaseFrom(
  /** With more than one statement, or `inTransaction`, all of them succeed or none does. */
  execute: (
    statements: { sql: string; values: SqliteValue[] }[],
    inTransaction: boolean,
  ) => Promise<SqliteResult<Record<string, unknown>>[]>,
): SqliteDatabase {
  interface Statement extends SqliteStatement {
    readonly query: { sql: string; values: SqliteValue[] };
  }
  const statement = (sql: string, values: SqliteValue[]): Statement => {
    const query = { sql, values };
    const all = async <Row>() => {
      const [result] = await execute([query], false);
      return (result ?? { results: [], meta: { changes: 0 } }) as SqliteResult<Row>;
    };
    return {
      query,
      bind: (...bound) => statement(sql, checkValues(bound)),
      run: all,
      all,
      first: async <Row>() => (await all<Row>()).results[0] ?? null,
    };
  };
  const database: SqliteDatabase = {
    prepare: (sql) => statement(sql, []),
    async batch<Row>(statements: SqliteStatement[]) {
      if (statements.length === 0) return [];
      const queries = statements.map((s) => (s as Statement).query);
      return (await execute(queries, true)) as SqliteResult<Row>[];
    },
    async size() {
      const row = await database.prepare(SIZE_QUERY).first<{ size: number }>();
      return row?.size ?? null;
    },
  };
  return database;
}
