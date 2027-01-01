import {
  databaseFrom,
  type SqliteDatabase,
  type SqliteResult,
  type SqliteValue,
} from './database.js';

export interface TursoOptions {
  /** `libsql://name-you.turso.io`, or `http://localhost:8080` for a libSQL server of your own. */
  url: string;
  /** From `turso db tokens create <name>`. It is secret: keep it out of your code. */
  authToken?: string | undefined;
  /** Instead of the global `fetch`, for tests. */
  fetch?: typeof fetch;
}

/** Longer than any statement should take, and shorter than a Worker or a function may run. */
const TIMEOUT_MS = 20_000;

type Value =
  | { type: 'null' }
  | { type: 'integer'; value: string }
  | { type: 'float'; value: number }
  | { type: 'text'; value: string }
  | { type: 'blob'; base64: string };
type Condition = { type: 'ok'; step: number } | { type: 'not'; cond: Condition };
interface Step {
  condition?: Condition;
  stmt: { sql: string; args?: Value[] };
}
interface StatementResult {
  cols: { name: string | null }[];
  rows: Value[][];
  affected_row_count: number;
}
interface ServerError {
  message: string;
  code?: string | null;
}
interface PipelineResult {
  type: 'ok' | 'error';
  error?: ServerError;
  response?: {
    result?: { step_results: (StatementResult | null)[]; step_errors: (ServerError | null)[] };
  };
}

/**
 * Connects to a database on Turso, or to your own libSQL server, over HTTPS. It uses only `fetch`, so
 * it works in a Worker, in a cloud function and on a server.
 */
export function tursoDatabase({ url, authToken, ...options }: TursoOptions): SqliteDatabase {
  const endpoint = new URL('v2/pipeline', baseUrl(url));
  // Called without an object, which the global one in a Worker insists on.
  const send = (init: RequestInit) => (options.fetch ?? fetch)(endpoint, init);

  return databaseFrom(async (statements, inTransaction) => {
    const steps = statements.map(
      ({ sql, values }): Step => ({
        stmt: { sql, args: values.map(toValue) },
      }),
    );
    const all = inTransaction ? transaction(steps) : steps;
    const response = await send({
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(authToken && { authorization: `Bearer ${authToken}` }),
      },
      body: JSON.stringify({
        requests: [{ type: 'batch', batch: { steps: all } }, { type: 'close' }],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw await failure(response);

    const { results } = (await response.json()) as { results: PipelineResult[] };
    const [batch] = results;
    const result = batch?.response?.result;
    if (!result) throw new Error(`The database failed: ${batch?.error?.message ?? 'no answer'}`);
    // The first error is the cause. A later one can only say that there is nothing to roll back.
    const error = result.step_errors.find((e) => e !== null);
    if (error) throw new Error(`The database failed: ${error.message}`);
    const own = inTransaction ? result.step_results.slice(1, -2) : result.step_results;
    return own.map(toResult);
  });
}

/** Each step runs only when the one before it worked, and everything is undone when one did not. */
function transaction(steps: Step[]): Step[] {
  const after = (step: number): Condition => ({ type: 'ok', step });
  const commit = steps.length + 1;
  return [
    { stmt: { sql: 'BEGIN IMMEDIATE' } },
    ...steps.map((step, i) => ({ ...step, condition: after(i) })),
    { stmt: { sql: 'COMMIT' }, condition: after(commit - 1) },
    { stmt: { sql: 'ROLLBACK' }, condition: { type: 'not', cond: after(commit) } },
  ];
}

function baseUrl(url: string): URL {
  const base = new URL(url.replace(/^(?:libsql|turso):/i, 'https:'));
  const isLocal = /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && isLocal)) {
    throw new Error('The address of the database must start with libsql:// or https://');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return base;
}

/** Says what to do about it, without the token or the address, because errors end up in logs. */
async function failure(response: Response): Promise<Error> {
  if (response.status === 401 || response.status === 403) {
    return new Error(`The database refused the token (${response.status})`);
  }
  const text = await response.text().catch(() => '');
  let message = text;
  try {
    const body = JSON.parse(text) as { message?: string; error?: string };
    message = body.message ?? body.error ?? text;
  } catch {
    // A proxy in between can answer with a page.
  }
  return new Error(`The database answered ${response.status}: ${message.slice(0, 200)}`);
}

function toValue(value: SqliteValue): Value {
  if (value === null) return { type: 'null' };
  if (typeof value === 'string') return { type: 'text', value };
  return Number.isSafeInteger(value)
    ? { type: 'integer', value: String(value) }
    : { type: 'float', value };
}

function fromValue(value: Value): unknown {
  if (value.type === 'null') return null;
  if (value.type === 'integer') return Number(value.value);
  return value.type === 'blob' ? value.base64 : value.value;
}

function toResult(result: StatementResult | null): SqliteResult<Record<string, unknown>> {
  if (!result) throw new Error('The database failed: a statement was skipped');
  const names = result.cols.map(({ name }) => name ?? '');
  return {
    results: result.rows.map((row) =>
      Object.fromEntries(row.map((value, i) => [names[i], fromValue(value)])),
    ),
    meta: { changes: result.affected_row_count },
  };
}
