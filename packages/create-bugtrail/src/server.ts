import { randomBytes } from 'node:crypto';

/** Where Bugtrail can run, apart from Cloudflare. */
export type ServerPlace = 'docker' | 'node';
export type ServerDatabase = 'sqlite' | 'postgres' | 'mysql' | 'turso';

interface Choice {
  about: string;
  address: string;
  packages: Record<string, string>;
  prepare: string;
}

const own = (title: string) =>
  `First create a ${title} database, and put its address in the file \`.env\` in this folder. It holds a password: Git leaves
the file out, and you should not send it to anyone.`;

export const SERVER_DATABASES: Record<ServerDatabase, Choice> = {
  sqlite: {
    about: 'SQLite       A file on this server. Nothing else to install. The usual choice.',
    address: 'sqlite:./bugtrail.db',
    packages: { 'bugtrail-storage-sqlite': '' },
    prepare:
      'Errors are stored in the file `bugtrail.db` in this folder. There is nothing else to set up.',
  },
  postgres: {
    about: 'Postgres     Version 14 or newer. For many errors, or several servers.',
    address: '',
    packages: { 'bugtrail-queue-postgres': '', 'bugtrail-storage-postgres': '', pg: '^8.23.1' },
    prepare: own('Postgres'),
  },
  mysql: {
    about: 'MySQL        Version 8.0.19 or newer. Not MariaDB.',
    address: '',
    packages: { 'bugtrail-storage-mysql': '', mysql2: '^3.27.0' },
    prepare: own('MySQL'),
  },
  turso: {
    about: 'Turso        SQLite, hosted by Turso or on your own libSQL server.',
    address: '',
    packages: { 'bugtrail-storage-sqlite': '' },
    prepare: own('Turso'),
  },
};

export const isServerDatabase = (name: string): name is ServerDatabase =>
  Object.hasOwn(SERVER_DATABASES, name);

const EXAMPLES: Record<ServerDatabase, string> = {
  sqlite: '',
  postgres: 'postgres://user:password@host:5432/database',
  mysql: 'mysql://user:password@host:3306/database',
  turso: 'libsql://name-you.turso.io',
};

const secret = () => randomBytes(32).toString('hex');

/** The file .env of a server, with secrets of its own. */
export function serverSettings(
  place: ServerPlace,
  database: ServerDatabase,
  size: string,
  whenFull: string,
): string {
  const where =
    place === 'docker'
      ? `# Between Bugtrail and its database, which nobody else can reach. Do not change it after the first start.
DATABASE_PASSWORD=${secret()}
`
      : `# Where errors are stored.${
          EXAMPLES[database] &&
          ` Such as ${EXAMPLES[database]}
# If the password has characters such as @ : / # ? or %, write them as %40 %3A %2F %23 %3F %25.`
        }
BUGTRAIL_DATABASE_URL=${SERVER_DATABASES[database].address}
${database === 'turso' ? '# From: turso db tokens create <name>\nBUGTRAIL_DATABASE_TOKEN=\n' : ''}`;
  return `# The settings of Bugtrail: https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md#settings
# This file holds secrets. Git leaves it out; do not send it to anyone.

${where}
# Encrypts the addresses and passwords of your alerts. Keep it: with another one, they have to be set up again.
BUGTRAIL_SECRET=${secret()}

# How many GB errors may take, and what happens when they nearly do: delete-oldest or refuse.
BUGTRAIL_MAX_DATABASE_GB=${size}
BUGTRAIL_WHEN_FULL=${whenFull}

# The address that people and apps use, such as https://errors.example.com
BUGTRAIL_URL=
`;
}
