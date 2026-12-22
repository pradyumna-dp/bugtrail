declare module 'cloudflare:workers' {
  export const env: Record<'DB' | 'EMPTY_DB', import('@cloudflare/workers-types').D1Database>;
}

declare module '*.sql?raw' {
  const sql: string;
  export default sql;
}
