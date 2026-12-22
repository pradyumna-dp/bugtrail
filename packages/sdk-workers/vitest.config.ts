import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [cloudflareTest({ miniflare: { compatibilityDate: '2026-12-01' } })],
  test: { name: 'sdk-workers', include: ['test/**/*.test.ts'] },
});
