// Workers cannot read files, so the SQL files are also compiled into a TypeScript module.
// Run it in the folder of a storage package.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = 'migrations';

const migrations = readdirSync(folder)
  .filter((name) => /^\d{4}_\w+\.sql$/.test(name))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(folder, name), 'utf8') }));

const entries = migrations.map(
  ({ name, sql }) => `  { name: ${JSON.stringify(name)}, sql: ${JSON.stringify(sql)} },\n`,
);
writeFileSync(
  'src/migrations.generated.ts',
  `// Generated from migrations/*.sql by scripts/generate-migrations.mjs. Do not edit.\n` +
    `export const MIGRATIONS = [\n${entries.join('')}] as const;\n`,
);
