import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'sdk-web', environment: 'happy-dom', include: ['test/**/*.test.ts'] },
});
