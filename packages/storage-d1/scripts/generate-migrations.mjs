// Workers cannot read files, so the SQL files are also compiled into a TypeScript module.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const folder = new URL('../migrations/', import.meta.url);
const output = new URL('../src/migrations.generated.ts', import.meta.url);

const migrations = readdirSync(folder)
  .filter((name) => /^\d{4}_\w+\.sql$/.test(name))
  .sort()
  .map((name) => ({ name, sql: readFileSync(new URL(name, folder), 'utf8') }));

const entries = migrations.map(
  ({ name, sql }) => `  { name: ${JSON.stringify(name)}, sql: ${JSON.stringify(sql)} },\n`,
);
writeFileSync(
  output,
  `// Generated from migrations/*.sql by scripts/generate-migrations.mjs. Do not edit.\n` +
    `export const MIGRATIONS = [\n${entries.join('')}] as const;\n`,
);
