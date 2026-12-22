import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setUpLocalDatabase } from './local-setup.ts';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

const { projectId, ingestKey, readKey } = await setUpLocalDatabase({
  configPath: path('../wrangler.toml'),
  allowedOrigins: ['http://localhost:5173'],
});

// Both files are ignored by Git. The read key is secret, so it stays out of the web app's file, and
// out of .env files, which wrangler would load into the Worker.
writeFileSync(
  path('../../web/.env.local'),
  `VITE_BUGTRAIL_URL=http://localhost:8787\nVITE_BUGTRAIL_KEY=${ingestKey}\n`,
);
writeFileSync(
  path('../keys.local'),
  `BUGTRAIL_PROJECT_ID=${projectId}\nBUGTRAIL_READ_KEY=${readKey}\n`,
);
console.log(
  'Local database ready. Keys are in examples/web/.env.local and examples/workers/keys.local.',
);
