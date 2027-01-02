/**
 * Adds a database that single projects can keep their errors in: to the Wrangler config, to .env and to
 * the settings of Bugtrail. Nothing is created yet; "deploy" does that.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { DATABASE_NAME } from 'bugtrail-core';
import { type Database, MOUNTED_BINDING, type ProjectConfig } from './config.js';
import { CHOICES, type Choice, type Names } from './database-code.js';
import { CliError } from './error.js';
import { loadWrangler } from './load-wrangler.js';

const TITLES: Record<Database['kind'], string> = {
  d1: 'Cloudflare D1',
  server: 'Postgres or MySQL, through Hyperdrive',
  turso: 'Turso',
  address: '',
};
const titleOf = (database: Database) =>
  database.kind === 'address' ? database.setting.address.engine : TITLES[database.kind];

export function listDatabases({ database, others }: ProjectConfig): string[] {
  return [
    `(main)  ${titleOf(database)}`,
    ...[...others].map(([name, database]) => `${name}  ${titleOf(database)}`),
    ...(others.size === 0
      ? ['', 'Add one with: bugtrail database add shop --database postgres']
      : []),
  ];
}

export function addDatabase(
  cwd: string,
  project: ProjectConfig,
  name: string | undefined,
  options: { database?: string | undefined; size?: string | undefined },
): string[] {
  if (!name) throw new CliError('Name it: bugtrail database add shop --database postgres');
  if (!DATABASE_NAME.test(name)) {
    throw new CliError(
      'A name has up to 30 lowercase letters, digits and _, starts with a letter, and is not "main".',
    );
  }
  if (project.others.has(name)) throw new CliError(`There is a database "${name}" already.`);
  if (project.isServer) {
    const suffix = `_${name.toUpperCase()}`;
    return [
      'Add this to the settings of your server, such as the file .env:',
      '',
      `  BUGTRAIL_DATABASE_URL${suffix}=postgres://user:password@host:5432/database`,
      `  BUGTRAIL_MAX_DATABASE_GB${suffix}=${options.size ?? 1}`,
      '',
      'Then start the server again, and:',
      '  bugtrail migrate',
      `  bugtrail project create "My app" --in ${name}`,
    ];
  }
  const kind = options.database ?? '';
  const choice = Object.hasOwn(CHOICES, kind) ? CHOICES[kind] : undefined;
  if (!choice) throw new CliError('Say which kind: --database d1, postgres, mysql or turso');
  const size = options.size ?? (kind === 'd1' ? undefined : '1');
  if (size !== undefined && !(Number(size) >= 0.05 && /^\d+(\.\d+)?$/.test(size))) {
    throw new CliError('--size has to be a number of GB, such as 1 or 0.5.');
  }

  const suffix = `_${name.toUpperCase()}`;
  const names = { binding: `${project.isMounted ? MOUNTED_BINDING : 'DB'}${suffix}`, suffix };
  const shown = (path: string) => relative(cwd, path).replaceAll('\\', '/');
  const done: string[] = [];
  const byHand: string[] = [];

  const block = choice.config(names, `${project.name}-${name.replaceAll('_', '-')}`);
  if (
    addToWrangler(project.path, kind === 'turso', block, kind === 'postgres' || kind === 'mysql')
  ) {
    done.push(`Added it to ${shown(project.path)}.`);
  } else byHand.push(`Add this to ${shown(project.path)}:\n\n${block}`);

  const code = settingsFile(project);
  const entry = settingsEntry(name, names, choice, size);
  if (code && addToSettings(code, choice, names, entry)) done.push(`Added it to ${shown(code)}.`);
  else {
    byHand.push(
      `Add this to the settings of Bugtrail${code ? ` in ${shown(code)}` : ''}, next to "storage":\n\n${choice.imports.join('\n')}\n\n  databases: {\n${entry}  },`,
    );
  }

  const env = join(dirname(project.path), '.env');
  const settings = choice.settings?.(names);
  if (settings) {
    const before = existsSync(env) ? readFileSync(env, 'utf8') : '';
    appendFileSync(
      env,
      `${before && !before.endsWith('\n') ? '\n' : ''}\n# The database "${name}".${settings}`,
      {
        mode: 0o600,
      },
    );
    done.push('Made a place for its address in .env. Keep that file out of Git.');
  }

  const dev = [...(choice.devPackages ?? [])];
  return [
    ...done,
    ...byHand.flatMap((text) => ['', text]),
    '',
    'Next:',
    `  npm install ${choice.packages.join(' ')}`,
    ...(dev.length > 0 ? [`  npm install --save-dev ${dev.join(' ')}`] : []),
    ...(settings ? ['  put the address of the database in .env'] : []),
    ...(project.isMounted
      ? [
          ...choice.next(`${project.name}-${name.replaceAll('_', '-')}`, names),
          '  npx bugtrail migrate --remote',
          '  npx wrangler deploy',
        ]
      : ['  npx bugtrail deploy']),
    `  npx bugtrail project create "My app" --in ${name} --remote`,
  ];
}

/** Puts the file back if it cannot be read any more. */
function change(path: string, text: string, works: () => boolean): boolean {
  const before = readFileSync(path, 'utf8');
  const windows = before.includes('\r\n');
  writeFileSync(path, windows ? text.replace(/\r?\n/g, '\r\n') : text);
  try {
    if (works()) return true;
  } catch {
    // Put back below.
  }
  writeFileSync(path, before);
  return false;
}

function addToWrangler(path: string, isVar: boolean, block: string, needsNode: boolean): boolean {
  if (!path.endsWith('.toml')) return false;
  let text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  if (isVar) {
    text = /^\[vars\]$/m.test(text)
      ? text.replace(/^\[vars\]$/m, `[vars]\n${block}`)
      : `${text.trimEnd()}\n\n[vars]\n${block}\n`;
  } else text = `${text.trimEnd()}\n\n${block}`;
  // For the package that connects to the database.
  if (needsNode && !text.includes('nodejs_compat')) {
    text = /^compatibility_flags = \[/m.test(text)
      ? text.replace(/^compatibility_flags = \[/m, '$&"nodejs_compat", ')
      : text.replace(/^compatibility_date = .*$/m, '$&\ncompatibility_flags = ["nodejs_compat"]');
  }
  return change(path, text, () => {
    const config = loadWrangler().unstable_readConfig({ config: path });
    return !needsNode || config.compatibility_flags.includes('nodejs_compat');
  });
}

/** Where create-bugtrail and "init" write the settings. */
function settingsFile({ path }: ProjectConfig): string | undefined {
  const main = loadWrangler().unstable_readConfig({ config: path }).main;
  return [
    join(dirname(path), 'bugtrail.config.ts'),
    ...(main ? [join(dirname(main), 'bugtrail.ts'), join(dirname(main), 'bugtrail.js')] : []),
  ].find((file) => existsSync(file));
}

function settingsEntry(name: string, names: Names, choice: Choice, size: string | undefined) {
  const bytes = size && String(Math.round(Number(size) * 1e9)).replace(/\B(?=(\d{3})+$)/g, '_');
  return `    ${name}: {
      storage: ${choice.storage(names, '      ')},
${bytes ? `      maxDatabaseBytes: ${bytes},\n` : ''}    },
`;
}

/** False when the file does not look the way Bugtrail wrote it, and then it is left alone. */
function addToSettings(path: string, choice: Choice, names: Names, entry: string): boolean {
  const typed = basename(path).endsWith('.ts');
  let text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  const place = (pattern: RegExp, add: (found: string) => string) => {
    if (!pattern.test(text)) return false;
    text = text.replace(pattern, (found) => add(found));
    return true;
  };

  const types = choice.types.filter((type) => !new RegExp(`\\b${type}\\b`).test(text));
  const imports = [
    ...(typed && types.length > 0
      ? [`import type { ${types.join(', ')} } from '@cloudflare/workers-types';`]
      : []),
    ...choice.imports.filter((line) => !text.includes(line)),
  ];
  const first = typed && choice.first && !text.includes(choice.first.trim()) ? choice.first : '';
  // After the last of the imports that are there.
  const hasImports =
    imports.length === 0 ||
    place(/^(?:import .*;\n)+/m, (found) => `${found}${imports.join('\n')}\n`);
  const hasEnv =
    !typed ||
    place(/^(?:export )?interface \w*Env \{\n/m, (found) => `${found}${choice.env(names)}\n`);
  const hasEntry =
    place(/^ {2}databases: \{\n/m, (found) => `${found}${entry}`) ||
    place(
      /^ {2}limits: \{\n/m,
      (found) =>
        `  // More databases, for projects that were created in them. Each has its own space.\n  databases: {\n${entry}  },\n${found}`,
    );
  if (!hasImports || !hasEnv || !hasEntry) return false;
  return change(path, `${first}${text}`, () => true);
}
