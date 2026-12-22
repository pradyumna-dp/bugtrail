import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // Relative, so the files also work below a path such as /bugtrail/.
  base: './',
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:8787' } },
});
