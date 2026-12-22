import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'e2e',
    include: ['test/**/*.test.ts'],
    globalSetup: './test/global-setup.ts',
    testTimeout: 20_000,
    environment: 'happy-dom',
    // The page's address decides the Origin header, which the ingest key is restricted to.
    environmentOptions: { happyDOM: { url: 'http://localhost:5173/checkout' } },
  },
});
