import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      miniflare: {
        compatibilityDate: '2026-12-01',
        d1Databases: ['DB', 'EMPTY_DB'],
        ratelimits: { LIMITER: { namespace_id: '1', simple: { limit: 2, period: 60 } } },
      },
    }),
  ],
  test: { name: 'runtime-workers', include: ['test/**/*.test.ts'] },
});
