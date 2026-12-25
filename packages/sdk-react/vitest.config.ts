import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { name: 'sdk-react', environment: 'happy-dom', include: ['test/**/*.test.tsx'] },
});
