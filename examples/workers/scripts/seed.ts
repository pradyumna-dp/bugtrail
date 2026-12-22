import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setUpLocalDatabase } from './local-setup.ts';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

const { appKey, projectId, ingestKey, readKey } = await setUpLocalDatabase({
  configPath: path('../wrangler.toml'),
  allowedOrigins: ['http://localhost:5173', 'http://localhost:5174'],
});

// All these files are ignored by Git. The read key is secret, so it stays out of the apps' files, and
// out of .env files, which wrangler would load into the Worker.
const url = 'http://localhost:8787';
for (const app of ['web', 'react']) {
  writeFileSync(
    path(`../../${app}/.env.local`),
    `VITE_BUGTRAIL_URL=${url}\nVITE_BUGTRAIL_KEY=${ingestKey}\n`,
  );
}
writeFileSync(path('../../node/.env.local'), `BUGTRAIL_URL=${url}\nBUGTRAIL_KEY=${appKey}\n`);
writeFileSync(path('../../shop-worker/.dev.vars'), `BUGTRAIL_KEY=${appKey}\n`);

writeFileSync(
  path('../keys.local'),
  `BUGTRAIL_PROJECT_ID=${projectId}\nBUGTRAIL_READ_KEY=${readKey}\n`,
);
console.log(`Local database ready. The other examples have their keys now. For Android:
  ./gradlew installDebug -PbugtrailKey=${appKey}`);
