export type DatabaseName = 'd1' | 'postgres' | 'mysql' | 'turso';

interface Database {
  title: string;
  /** For the question that setup asks. */
  about: string;
  /** Lines of bugtrail.config.ts. */
  imports: string[];
  /** Before the imports. */
  first?: string;
  env: string[];
  storage: string[];
  /** In wrangler.toml, in place of the D1 database. */
  wrangler: string;
  flags?: string;
  dependencies: Record<string, string>;
  devDependencies?: Record<string, string>;
  /** Files that hold addresses and passwords. Git leaves them out. */
  files?: Record<string, string>;
  /** In the README, before and after the commands that deploy. */
  prepare: string;
  local: string;
}

const HYPERDRIVE = `# Cloudflare Hyperdrive keeps connections to your database open, and the Worker uses those.
# "bugtrail deploy" creates it from the address in .env, and fills in its ID.
[[hyperdrive]]
binding = "DB"
id = "00000000000000000000000000000000"`;

const server = (title: string, scheme: string, port: number, hosts: string) => ({
  env: [
    '  /** The connection to your database, through Cloudflare Hyperdrive. */',
    '  DB: Hyperdrive;',
  ],
  wrangler: HYPERDRIVE,
  // For the package that connects to the database.
  flags: 'compatibility_flags = ["nodejs_compat"]',
  files: {
    '.env': `# Where your errors are stored. This file stays on your computer: Git leaves it out.
# If the password has characters such as @ : / # ? or %, write them as %40 %3A %2F %23 %3F %25.

# Your ${title} database. "bugtrail deploy" gives this address to Cloudflare, and every command with
# --remote uses it.
BUGTRAIL_DATABASE_URL=

# Another ${title} database, to try Bugtrail on this computer. "npm run dev" and the commands without
# --remote use it. It needs a user with a password: ${scheme}://user:password@localhost:${port}/bugtrail
CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB=
`,
  },
  prepare: `First create a ${title} database, such as on ${hosts}. Cloudflare has to be able to reach it from the
internet, with encryption. Then open the file \`.env\` in this folder and put its address after \`BUGTRAIL_DATABASE_URL=\`:

\`\`\`text
BUGTRAIL_DATABASE_URL=${scheme}://user:password@host:${port}/database
\`\`\`

That address holds a password. Git leaves the file out; do not send it to anyone.`,
  local: `You need a second ${title} database for this, on this computer. Put its address in \`.env\`, after
\`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB=\`. Then:`,
});

export const DATABASES: Record<DatabaseName, Database> = {
  d1: {
    title: 'D1',
    about: 'Cloudflare D1   Nothing else to sign up for. The usual choice.',
    imports: ["import { d1Storage } from 'bugtrail-storage-d1';"],
    env: ['  DB: D1Database;'],
    storage: ['  storage: d1Storage(env.DB),'],
    wrangler: '',
    dependencies: {},
    prepare: '',
    local: '',
  },
  postgres: {
    ...server('Postgres', 'postgres', 5432, 'Neon, Supabase or Amazon RDS'),
    title: 'Postgres',
    about: 'Postgres        Version 14 or newer. Your own, or one from Neon, Supabase or RDS.',
    imports: [
      "import { postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';",
      "import { Client } from 'pg';",
    ],
    storage: [
      '  // A Worker cannot keep a connection between requests, so each use makes a new one.',
      '  storage: postgresStorage(',
      '    postgresDatabase(() => {',
      '      const { connectionString } = env.DB;',
      '      return new Client({ connectionString, connectionTimeoutMillis: 10_000 });',
      '    }),',
      '  ),',
    ],
    dependencies: { 'bugtrail-storage-postgres': '', pg: '^8.23.1' },
    devDependencies: { '@types/node': '^22.19.0', '@types/pg': '^8.23.1' },
  },
  mysql: {
    ...server('MySQL', 'mysql', 3306, 'Amazon RDS or Google Cloud SQL'),
    title: 'MySQL',
    about: 'MySQL           Version 8.0.19 or newer. Not MariaDB.',
    // The types of mysql2 need it.
    first: '/// <reference types="node" />\n',
    imports: [
      "import { mysqlDatabase, mysqlStorage } from 'bugtrail-storage-mysql';",
      "import { createConnection } from 'mysql2/promise';",
    ],
    storage: [
      '  // A Worker cannot keep a connection between requests, so each use makes a new one.',
      '  storage: mysqlStorage(',
      '    mysqlDatabase(() => {',
      '      const { host, port, user, password, database } = env.DB;',
      '      return createConnection({',
      '        ...{ host, port, user, password, database },',
      '        // Workers may not make code from text.',
      '        disableEval: true,',
      '        // Safe, because this goes to Hyperdrive, inside Cloudflare.',
      '        allowPublicKeyRetrieval: true,',
      '      });',
      '    }),',
      '  ),',
    ],
    dependencies: { 'bugtrail-storage-mysql': '', mysql2: '^3.27.0' },
    devDependencies: { '@types/node': '^22.19.0' },
  },
  turso: {
    title: 'Turso',
    about: 'Turso           SQLite, hosted by Turso or on your own libSQL server.',
    imports: [
      "import { sqliteStorage } from 'bugtrail-storage-sqlite';",
      "import { tursoDatabase } from 'bugtrail-storage-sqlite/turso';",
    ],
    env: [
      '  /** Secrets of the Worker. "bugtrail deploy" sets them from .env. */',
      '  BUGTRAIL_TURSO_URL: string;',
      '  BUGTRAIL_TURSO_TOKEN?: string;',
    ],
    storage: [
      '  storage: sqliteStorage(',
      '    tursoDatabase({ url: env.BUGTRAIL_TURSO_URL, authToken: env.BUGTRAIL_TURSO_TOKEN }),',
      '  ),',
    ],
    wrangler: `# Tells the bugtrail commands where the errors are. The address and the token are in .env, and
# "bugtrail deploy" makes them secrets of the Worker.
[vars]
BUGTRAIL_DATABASE = "turso"`,
    dependencies: { 'bugtrail-storage-sqlite': '' },
    files: {
      '.env': `# Where your errors are stored. This file stays on your computer: Git leaves it out.
# "bugtrail deploy" gives both to Cloudflare, and every command with --remote uses them.

# From: turso db show <name> --url
BUGTRAIL_TURSO_URL=

# From: turso db tokens create <name>
BUGTRAIL_TURSO_TOKEN=
`,
      '.dev.vars': `# For trying Bugtrail on this computer: "npm run dev" and the commands without --remote use this.
# Start the database with: turso dev --db-file local.db
BUGTRAIL_TURSO_URL=http://127.0.0.1:8080
`,
    },
    prepare: `First create a database with [Turso's command line](https://docs.turso.tech/cli/introduction):

\`\`\`sh
turso db create errors
turso db show errors --url
turso db tokens create errors
\`\`\`

Open the file \`.env\` in this folder, and put the address after \`BUGTRAIL_TURSO_URL=\` and the token after
\`BUGTRAIL_TURSO_TOKEN=\`. The token is a secret. Git leaves the file out; do not send it to anyone.`,
    local: `Start a local database first, in another terminal: \`turso dev --db-file local.db\`. Then:`,
  },
};

export const isDatabase = (name: string): name is DatabaseName => Object.hasOwn(DATABASES, name);
