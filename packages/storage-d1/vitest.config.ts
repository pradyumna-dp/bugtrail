import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      miniflare: { compatibilityDate: '2026-12-01', d1Databases: ['DB', 'EMPTY_DB', 'OLD_DB'] },
    }),
  ],
  test: { name: 'storage-d1', include: ['test/**/*.test.ts'] },
});
