import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';

/**
 * A small stand-in for a libSQL server: the pipeline endpoint of its HTTP protocol, on a database in
 * memory. turso.test.ts checks it with Turso's own client, and CI runs the same tests on a real one.
 */
export async function startLibsqlServer(token: string) {
  const db = new DatabaseSync(':memory:');
  const requests: { path: string; body: string }[] = [];

  const toValue = (value: unknown) => {
    if (value === null) return { type: 'null' };
    if (typeof value === 'string') return { type: 'text', value };
    return Number.isInteger(value)
      ? { type: 'integer', value: String(value) }
      : { type: 'float', value };
  };
  // biome-ignore lint/suspicious/noExplicitAny: JSON from the client, as it comes
  const fromValue = (v: any) =>
    v.type === 'null' ? null : v.type === 'text' ? v.value : Number(v.value);

  // biome-ignore lint/suspicious/noExplicitAny: JSON from the client, as it comes
  function execute(stmt: any, texts: Map<number, string>) {
    const statement = db.prepare(stmt.sql ?? texts.get(stmt.sql_id) ?? '');
    const args = (stmt.args ?? []).map(fromValue);
    const cols = statement.columns().map(({ name }) => ({ name, decltype: null }));
    statement.setReturnArrays(true);
    const rows = cols.length > 0 ? (statement.all(...args) as unknown as unknown[][]) : [];
    const changed = cols.length > 0 ? 0 : Number(statement.run(...args).changes);
    return {
      cols,
      rows: rows.map((row) => row.map(toValue)),
      affected_row_count: changed,
      last_insert_rowid: null,
      rows_read: 0,
      rows_written: 0,
      query_duration_ms: 0,
    };
  }

  // biome-ignore lint/suspicious/noExplicitAny: JSON from the client, as it comes
  function batch(steps: any[], texts: Map<number, string>) {
    const step_results: unknown[] = [];
    const step_errors: unknown[] = [];
    // biome-ignore lint/suspicious/noExplicitAny: JSON from the client, as it comes
    const holds = (c: any): boolean => {
      if (!c) return true;
      if (c.type === 'ok') return Boolean(step_results[c.step]);
      if (c.type === 'error') return Boolean(step_errors[c.step]);
      if (c.type === 'not') return !holds(c.cond);
      if (c.type === 'and') return c.conds.every(holds);
      if (c.type === 'or') return c.conds.some(holds);
      if (c.type === 'is_autocommit') return !db.isTransaction;
      throw new Error(`unknown condition ${c.type}`);
    };
    for (const { condition, stmt } of steps) {
      let [result, error]: unknown[] = [null, null];
      if (holds(condition)) {
        try {
          result = execute(stmt, texts);
        } catch (thrown) {
          error = { message: (thrown as Error).message, code: 'SQLITE_ERROR' };
        }
      }
      step_results.push(result);
      step_errors.push(error);
    }
    return { step_results, step_errors };
  }

  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (data) => {
      body += data;
    });
    request.on('end', () => {
      const path = request.url ?? '';
      const answer = (status: number, value: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      if (request.headers.authorization !== `Bearer ${token}`) {
        return answer(401, { error: 'Unauthorized' });
      }
      if (request.method === 'GET') return answer(path === '/v2' ? 200 : 404, {});
      if (path !== '/v2/pipeline') return answer(404, { error: 'not found' });
      requests.push({ path, body });
      const texts = new Map<number, string>();
      const results = JSON.parse(body).requests.map(
        // biome-ignore lint/suspicious/noExplicitAny: JSON from the client, as it comes
        ({ type, stmt, batch: given, sql_id, sql }: any) => {
          try {
            if (type === 'store_sql') texts.set(sql_id, sql);
            const result =
              type === 'execute'
                ? execute(stmt, texts)
                : type === 'batch'
                  ? batch(given.steps, texts)
                  : undefined;
            return { type: 'ok', response: { type, ...(result && { result }) } };
          } catch (error) {
            return { type: 'error', error: { message: (error as Error).message } };
          }
        },
      );
      answer(200, { baton: null, base_url: null, results });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, requests, close: () => server.close() };
}
