import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'storage-postgres',
    include: ['test/**/*.test.ts'],
    // Making a database takes a second or more.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
