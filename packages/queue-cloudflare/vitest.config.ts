import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './test/consumer.ts',
      miniflare: {
        compatibilityDate: '2026-12-01',
        queueProducers: { EVENTS: 'events' },
        queueConsumers: { events: { maxBatchSize: 100, maxBatchTimeout: 0 } },
      },
    }),
  ],
  test: { name: 'queue-cloudflare', include: ['test/**/*.test.ts'] },
});
