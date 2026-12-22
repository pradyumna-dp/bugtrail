declare module 'cloudflare:workers' {
  export const env: Record<
    'DB' | 'EMPTY_DB' | 'OLD_DB',
    import('@cloudflare/workers-types').D1Database
  >;
}

interface ImportMeta {
  glob<T>(pattern: string, options: object): Record<string, T>;
}
