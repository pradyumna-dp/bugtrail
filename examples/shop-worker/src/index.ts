import { bugtrail, withBugtrail } from 'bugtrail-sdk-workers';

interface Env {
  BUGTRAIL_URL: string;
  /** In .dev.vars on this computer. An ingest key is no secret, so [vars] is fine for a real one. */
  BUGTRAIL_KEY: string;
  /** Only with a service binding; see wrangler.toml. */
  BUGTRAIL?: Fetcher;
}

function findPrice(product: string): never {
  throw new TypeError(`${product} has no price`);
}

export default withBugtrail<Env>(
  (env) => ({
    url: env.BUGTRAIL_URL,
    key: env.BUGTRAIL_KEY,
    release: '1.0.0',
    environment: 'development',
    ...(env.BUGTRAIL && { service: env.BUGTRAIL }),
  }),
  {
    async fetch(request, _env, ctx) {
      const { pathname } = new URL(request.url);
      if (pathname === '/crash') findPrice('Coffee');
      if (pathname === '/caught') {
        try {
          findPrice('Tea');
        } catch (error) {
          bugtrail(ctx).captureException(error, { tags: { feature: 'prices' } });
          return new Response('No price today\n');
        }
      }
      return new Response('Open /caught or /crash\n');
    },
  },
);
