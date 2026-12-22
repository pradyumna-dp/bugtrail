declare module 'cloudflare:workers' {
  export const env: { EVENTS: import('@cloudflare/workers-types').Queue };
}
