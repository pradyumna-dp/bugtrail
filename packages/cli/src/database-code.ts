import { HYPERDRIVE_PLACEHOLDER, MOUNTED_BINDING, PLACEHOLDER_ID } from './config.js';

/** The code and settings that connect a Worker to each kind of database. */

/** What one database is called everywhere. */
export interface Names {
  /** In the Worker's environment, such as DB_SHOP. */
  binding: string;
  /** After the names of settings in .env, such as "_SHOP". Empty for the main database. */
  suffix: string;
}
export const MOUNTED: Names = { binding: MOUNTED_BINDING, suffix: '' };

export interface Choice {
  packages: string[];
  devPackages?: string[];
  imports: string[];
  /** Before the imports of a TypeScript file. */
  first?: string;
  /** From @cloudflare/workers-types. */
  types: string[];
  /** Lines of the type of the environment. */
  env(names: Names): string;
  /** The storage, as an expression that starts at this indentation. */
  storage(names: Names, indent: string): string;
  /** The limits in a config, for the main database. */
  size: string;
  /** In wrangler.toml. */
  config(names: Names, databaseName: string): string;
  /** In .env. */
  settings?(names: Names): string;
  /** What "init" says to do before the other steps at the end. */
  next(databaseName: string, names: Names): string[];
}

const indented = (lines: string[], indent: string) => lines.join(`\n${indent}`);

const SERVER: Pick<Choice, 'env' | 'types' | 'size' | 'config' | 'next'> = {
  env: ({ binding }) => `  ${binding}: Hyperdrive;`,
  types: ['Hyperdrive'],
  size: `    // The most that errors may take in the database, in bytes.
    maxDatabaseBytes: 1_000_000_000,`,
  config: ({ binding }) => `[[hyperdrive]]
binding = "${binding}"
id = "${HYPERDRIVE_PLACEHOLDER}"
`,
  next: (name) => [
    '  add "nodejs_compat" to compatibility_flags, if it is not there',
    '  put the address of the database in .env, as BUGTRAIL_DATABASE_URL=…, and keep that file out of Git',
    `  npx wrangler hyperdrive create ${name} --caching-disabled --connection-string="<the address>"`,
    '                                     and put its ID in place of the zeros',
  ],
};
const serverSettings =
  (scheme: string, port: number) =>
  ({ binding, suffix }: Names) =>
    `
BUGTRAIL_DATABASE_URL${suffix}=
# One on this computer, such as ${scheme}://user:password@localhost:${port}/bugtrail
CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${binding}=
`;

export const CHOICES: Record<string, Choice> = {
  d1: {
    packages: ['bugtrail-storage-d1'],
    imports: ["import { d1Storage } from 'bugtrail-storage-d1';"],
    types: ['D1Database'],
    env: ({ binding }) => `  ${binding}: D1Database;`,
    storage: ({ binding }) => `d1Storage(env.${binding})`,
    size: `    // What D1 holds: 500_000_000 on the free plan, 10_000_000_000 on the paid plan.
    maxDatabaseBytes: 500_000_000,`,
    config: ({ binding, suffix }, name) => `[[d1_databases]]
binding = "${binding}"
database_name = "${name}"
database_id = "${PLACEHOLDER_ID}"
${suffix ? `# Keeps it apart from the other databases on this computer, until it has an ID.\npreview_database_id = "${name}"\n` : ''}`,
    next: (name) => [`  npx wrangler d1 create ${name}     and put its ID in place of the zeros`],
  },
  postgres: {
    ...SERVER,
    packages: ['bugtrail-storage-postgres', 'pg'],
    devPackages: ['@types/pg'],
    imports: [
      "import { postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';",
      "import { Client } from 'pg';",
    ],
    storage: ({ binding }, indent) =>
      indented(
        [
          'postgresStorage(',
          '  // A Worker cannot keep a connection between requests, so each use makes a new one.',
          '  postgresDatabase(() => {',
          `    const { connectionString } = env.${binding};`,
          '    return new Client({ connectionString, connectionTimeoutMillis: 10_000 });',
          '  }),',
          ')',
        ],
        indent,
      ),
    settings: serverSettings('postgres', 5432),
  },
  mysql: {
    ...SERVER,
    packages: ['bugtrail-storage-mysql', 'mysql2'],
    devPackages: ['@types/node'],
    // The types of mysql2 need it.
    first: '/// <reference types="node" />\n',
    imports: [
      "import { mysqlDatabase, mysqlStorage } from 'bugtrail-storage-mysql';",
      "import { createConnection } from 'mysql2/promise';",
    ],
    storage: ({ binding }, indent) =>
      indented(
        [
          'mysqlStorage(',
          '  // A Worker cannot keep a connection between requests, so each use makes a new one.',
          '  mysqlDatabase(() => {',
          `    const { host, port, user, password, database } = env.${binding};`,
          '    return createConnection({',
          '      ...{ host, port, user, password, database },',
          '      // Workers may not make code from text.',
          '      disableEval: true,',
          '      // Safe, because this goes to Hyperdrive, inside Cloudflare.',
          '      allowPublicKeyRetrieval: true,',
          '    });',
          '  }),',
          ')',
        ],
        indent,
      ),
    settings: serverSettings('mysql', 3306),
  },
  turso: {
    packages: ['bugtrail-storage-sqlite'],
    imports: [
      "import { sqliteStorage } from 'bugtrail-storage-sqlite';",
      "import { tursoDatabase } from 'bugtrail-storage-sqlite/turso';",
    ],
    types: [],
    env: ({ suffix }) =>
      `  /** Secrets of the Worker. */\n  BUGTRAIL_TURSO_URL${suffix}: string;\n  BUGTRAIL_TURSO_TOKEN${suffix}?: string;`,
    storage: ({ suffix }, indent) =>
      indented(
        [
          'sqliteStorage(',
          '  tursoDatabase({',
          `    url: env.BUGTRAIL_TURSO_URL${suffix},`,
          `    authToken: env.BUGTRAIL_TURSO_TOKEN${suffix},`,
          '  }),',
          ')',
        ],
        indent,
      ),
    size: SERVER.size,
    config: ({ suffix }) => `BUGTRAIL_DATABASE${suffix} = "turso"`,
    settings: ({ suffix }) => `
BUGTRAIL_TURSO_URL${suffix}=
BUGTRAIL_TURSO_TOKEN${suffix}=
`,
    next: (_, { suffix }) => [
      `  add BUGTRAIL_DATABASE${suffix} = "turso" below [vars] in the Wrangler config, which the commands read`,
      `  put BUGTRAIL_TURSO_URL${suffix}=… and BUGTRAIL_TURSO_TOKEN${suffix}=… in .env, and keep that file out of Git`,
      `  npx wrangler secret put BUGTRAIL_TURSO_URL${suffix}`,
      `  npx wrangler secret put BUGTRAIL_TURSO_TOKEN${suffix}`,
    ],
  },
};
