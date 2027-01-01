import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  type AgentPermission,
  createKey,
  createProject,
  DatabaseUnavailableError,
  inviteUser,
  isOrigin,
  isPackageName,
  type KeyRecord,
  type Project,
  renewInvitation,
  SchemaOutdatedError,
  type StorageAdapter,
} from 'bugtrail-core';
import { R8_FILE } from 'bugtrail-core/source-maps';
import { newSecret } from 'bugtrail-runtime-node';
import { readProject, readServiceUrl, serverEnv } from './config.js';
import { openAll, type openDatabase } from './database.js';
import { addDatabase, listDatabases } from './database-add.js';
import { deploy, migrated } from './deploy.js';
import { CliError } from './error.js';
import { init } from './init.js';
import { addMcp } from './mcp-add.js';
import { ensureLocalSecret, ensureSecret } from './secret.js';
import { readR8Mapping, readSourceMaps } from './source-maps.js';
import { printable, type Terminal } from './terminal.js';
import type { Wrangler } from './wrangler.js';

export { CliError };

/** What the commands need from outside, so that tests can stand in for it. */
export interface Context {
  cwd: string;
  terminal: Terminal;
  wrangler: Wrangler;
  openDatabase: typeof openDatabase;
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
}

const HELP = `Usage: bugtrail <command>

  deploy                         Create what is missing on Cloudflare, migrate and deploy
  migrate                        Apply missing migrations to the database
  project create <name>          Create a project with an ingest key and a read key
                                 --in <name> keeps its errors in another database
  project list
  database add <name>            Add a database for single projects; --database postgres, mysql,
                                 turso or d1, and --size <GB>
  database list
  init                           Add Bugtrail to an existing Cloudflare Worker, on /bugtrail;
                                 --database postgres, mysql or turso for one that is not D1
  mcp add <agent>                Connect claude, codex or antigravity; --url for the address
  key create --project <id>      Create one more key; --type agent for a coding agent
  key list
  key revoke <key id>
  user invite <email>            Print a link to create or reset a login
  user list
  secret                         Create the key that encrypts alert addresses, if missing
  issues [project id]            List a project's issues, last seen first
  sourcemaps upload <folder>     Make errors from a minified build readable; needs --release
  mappings upload <mapping.txt>  The same for an Android app built with R8; needs --release
  sourcemaps list
  sourcemaps delete <release>

Options
  --remote           Use the real database; without it, the one on this computer. On a server of
                     your own there is only one, and this changes nothing
  --origin <origin>  Web origin that may use the ingest key; repeat it for several
  --android-app <name>  Android package the ingest key is for; repeat it for several
  --type <type>      ingest (default), read or agent, for key create
  --allow setup      Let an agent key create projects and ingest keys
  --read-only        Do not let an agent key change the status of issues
  --expires <days>   Stop the new key from working after this many days
  --name <name>      A name to recognise the key by
  --project <id>     The project, when there are several; repeat it for an agent key
  --release <name>   The release the build is for, the same as in init()
  --owner            Let the invited person manage everything, for user invite
  --json             Print JSON, for scripts
  --yes              Do not ask before making changes`;

const LOCAL_URL = 'http://localhost:8787';

interface Options {
  remote: boolean;
  json: boolean;
  yes: boolean;
  owner: boolean;
  origin: string[];
  'android-app': string[];
  project?: string[] | undefined;
  allow: string[];
  'read-only': boolean;
  release?: string | undefined;
  url?: string | undefined;
  database?: string | undefined;
  size?: string | undefined;
  in?: string | undefined;
  type?: string | undefined;
  name?: string | undefined;
  expires?: string | undefined;
}

export async function run(args: string[], context: Context): Promise<void> {
  const { terminal } = context;
  const { values, positionals } = parse(args);
  const [first, second, ...rest] = positionals;
  if (values.help || !first) return terminal.print(HELP);

  const options: Options = values;
  const command = ['project', 'key', 'user', 'sourcemaps', 'mappings', 'mcp', 'database'].includes(
    first,
  )
    ? `${first} ${second ?? ''}`.trim()
    : first;
  const operands = command === first ? positionals.slice(1) : rest;
  const limit = OPERANDS[command];
  if (limit === undefined) throw new CliError(`Unknown command "${command}".\n\n${HELP}`);
  if (operands.length > limit) {
    throw new CliError(`Unexpected "${operands[limit]}". Put quotes around a name with spaces.`);
  }

  // These two work in the folder of an app, which need not be a Bugtrail project.
  if (command === 'init') return terminal.print(init(context.cwd, options.database).join('\n'));
  if (command === 'mcp add') {
    const url = options.url ?? readServiceUrl(context.cwd);
    if (!url) throw new CliError('Give the address of your Bugtrail with --url.');
    return terminal.print(addMcp(context.cwd, operands[0] ?? '', url).join('\n'));
  }

  const project = readProject(context.cwd);
  if (project.isServer) {
    if (command === 'deploy') {
      throw new CliError(
        'Bugtrail runs on your own server here, and "deploy" is for Cloudflare. To upgrade, start the new version; see https://pradyumna-dp.github.io/bugtrail/guide/server/',
      );
    }
    if (command === 'secret') {
      return terminal.print(
        `Add this to the settings of your server, such as the file .env, and start it again:\n\n  BUGTRAIL_SECRET=${newSecret()}\n\nKeep it. With another one, the alerts that exist have to be set up again.`,
      );
    }
    // There is only one database, whether somebody adds this or not.
    options.remote = true;
  }
  if (command === 'deploy') return deploy(project, context, options.yes);
  if (command === 'secret') {
    const done = options.remote ? await ensureSecret(context) : ensureLocalSecret(context.cwd);
    return terminal.print(done);
  }

  if (command === 'database list') return terminal.print(listDatabases(project).join('\n'));
  if (command === 'database add') {
    return terminal.print(addDatabase(context.cwd, project, operands[0], options).join('\n'));
  }

  if (command === 'migrate') {
    const all = [[null, project.database] as const, ...project.others];
    for (const [name, database] of all) {
      const own = await context.openDatabase({ ...project, database }, options.remote);
      try {
        terminal.print(migrated((await own.migrate()).applied, name));
      } finally {
        await own.close();
      }
    }
    return;
  }

  const { storage, close } = await openAll(project, options.remote, context.openDatabase);
  try {
    await storage.checkSchema();
    if (options.in !== undefined && !project.others.has(options.in)) {
      const names =
        [...project.others.keys()].join(', ') || 'none yet; see "bugtrail database add"';
      throw new CliError(`There is no database "${options.in}" here. The names are: ${names}.`);
    }
    const { PORT, BUGTRAIL_URL } = project.isServer ? serverEnv(context.cwd) : {};
    const url = project.isServer
      ? BUGTRAIL_URL?.trim().replace(/\/$/, '') || `http://localhost:${PORT?.trim() || 8080}`
      : options.remote
        ? readServiceUrl(context.cwd)
        : LOCAL_URL;
    await manage(command, operands[0], storage, { ...options, address: url }, context);
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      const { cause } = error as { cause?: unknown };
      // The server log that the message points to is this terminal.
      const message = error.message.replace('; see the server log', '');
      throw new CliError(cause instanceof Error ? `${message}: ${cause.message}` : message);
    }
    if (!(error instanceof SchemaOutdatedError)) throw error;
    const fix =
      !options.remote || project.isServer
        ? 'bugtrail migrate'
        : project.isMounted
          ? 'bugtrail migrate --remote'
          : 'bugtrail deploy';
    throw new CliError(`The database is not up to date. Run "${fix}" first.`);
  } finally {
    await close();
  }
}

/** Every command, with the most operands it takes. */
const OPERANDS: Record<string, number> = {
  init: 0,
  'mcp add': 1,
  deploy: 0,
  secret: 0,
  migrate: 0,
  'database add': 1,
  'database list': 0,
  'project create': 1,
  'project list': 0,
  'key create': 0,
  'key list': 0,
  'key revoke': 1,
  'user invite': 1,
  'user list': 0,
  issues: 1,
  'sourcemaps upload': 1,
  'mappings upload': 1,
  'sourcemaps list': 0,
  'sourcemaps delete': 1,
};

function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        remote: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        yes: { type: 'boolean', short: 'y', default: false },
        owner: { type: 'boolean', default: false },
        origin: { type: 'string', multiple: true, default: [] },
        'android-app': { type: 'string', multiple: true, default: [] },
        project: { type: 'string', multiple: true },
        allow: { type: 'string', multiple: true, default: [] },
        'read-only': { type: 'boolean', default: false },
        release: { type: 'string' },
        url: { type: 'string' },
        database: { type: 'string' },
        size: { type: 'string' },
        in: { type: 'string' },
        type: { type: 'string' },
        name: { type: 'string' },
        expires: { type: 'string' },
      },
    });
  } catch (error) {
    throw new CliError(`${(error as Error).message}\n\n${HELP}`);
  }
}

async function manage(
  command: string,
  operand: string | undefined,
  storage: StorageAdapter,
  options: Options & { address: string | undefined },
  context: Context,
): Promise<void> {
  const { terminal } = context;
  const output = (value: unknown, lines: string[]) =>
    terminal.print(options.json ? JSON.stringify(value, null, 2) : lines.join('\n'));
  const url = options.address;

  switch (command) {
    case 'project create': {
      if (!operand) throw new CliError('Name the project: bugtrail project create "My app"');
      checkOrigins(options.origin);
      checkApps(options['android-app']);
      const project = await createProject(storage, { name: operand, database: options.in });
      const projectIds = [project.id];
      const ingest = await createKey(storage, {
        type: 'ingest',
        name: options.name ?? 'web',
        projectIds,
        ...(options.origin.length > 0 && { allowedOrigins: options.origin }),
        ...(options['android-app'].length > 0 && { allowedApps: options['android-app'] }),
      });
      const read = await createKey(storage, { type: 'read', name: 'read', projectIds });
      return output({ project, ingestKey: ingest.key, readKey: read.key, url: url ?? null }, [
        `Created "${printable(project.name)}" (${project.id})`,
        '',
        `Ingest key, public:  ${ingest.key}`,
        `Read key, secret:    ${read.key}`,
        '',
        'The read key is not shown again, so save it now.',
        ...(options.origin.length === 0 && options['android-app'].length === 0
          ? ['Any website can use this ingest key. Limit it by passing --origin.']
          : []),
        '',
        'In your web app, install bugtrail-sdk-web and add:',
        '',
        "  import { init } from 'bugtrail-sdk-web';",
        `  init({ url: '${url ?? 'https://your-bugtrail-address'}', key: '${ingest.key}' });`,
      ]);
    }
    case 'project list': {
      const projects = await storage.listProjects('all');
      return output(
        projects,
        projects.length
          ? projects.map((project) => `${project.id}  ${printable(project.name)}`)
          : ['No projects yet. Create one with: bugtrail project create "My app"'],
      );
    }
    case 'key create': {
      const type = options.type ?? 'ingest';
      if (type !== 'ingest' && type !== 'read' && type !== 'agent')
        throw new CliError('--type must be ingest, read or agent.');
      if (options.allow.some((permission) => permission !== 'setup')) {
        throw new CliError('--allow takes only setup.');
      }
      if (type !== 'agent' && (options.allow.length > 0 || options['read-only'])) {
        throw new CliError('--allow and --read-only only apply to agent keys.');
      }
      if (type !== 'ingest' && options.origin.length > 0) {
        throw new CliError('--origin only applies to ingest keys.');
      }
      if (type !== 'ingest' && options['android-app'].length > 0) {
        throw new CliError('--android-app only applies to ingest keys.');
      }
      checkOrigins(options.origin);
      checkApps(options['android-app']);
      const days = options.expires === undefined ? null : Number(options.expires);
      if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 3650)) {
        throw new CliError('--expires must be a number of days, from 1 to 3650.');
      }
      const setsUp = options.allow.includes('setup');
      // An agent that sets up projects may start before there is one.
      const startsEmpty =
        setsUp && !options.project && (await storage.listProjects('all')).length === 0;
      const chosen = startsEmpty
        ? []
        : await Promise.all(
            (type === 'agent' && options.project ? options.project : [options.project?.[0]]).map(
              (id) => findProject(storage, id),
            ),
          );
      const permissions: AgentPermission[] = [
        ...(options['read-only'] ? [] : (['triage'] as const)),
        ...(setsUp ? (['setup'] as const) : []),
      ];
      const { key, record } = await createKey(storage, {
        type,
        name: options.name ?? type,
        projectIds: chosen.map((project) => project.id),
        ...(type === 'agent' && { permissions }),
        ...(options.origin.length > 0 && { allowedOrigins: options.origin }),
        ...(options['android-app'].length > 0 && { allowedApps: options['android-app'] }),
        ...(days !== null && { expiresAt: Date.now() + days * 86_400_000 }),
      });
      return output({ id: record.id, key }, [
        `Created the ${type} key ${record.id} for ${
          chosen.map((project) => `"${printable(project.name)}"`).join(', ') || 'new projects'
        }:`,
        '',
        `  ${key}`,
        ...(type === 'ingest' ? [] : ['', 'It is not shown again.']),
        ...(record.expiresAt === null ? [] : ['', `It stops working ${expiry(record)}.`]),
        ...(type === 'agent'
          ? [
              `May: ${record.permissions?.join(', ')}. Connect your agent to ${url ?? 'your Bugtrail'}/mcp`,
              'with the header "Authorization: Bearer <the key>".',
            ]
          : []),
      ]);
    }
    case 'key list': {
      const keys = (await storage.listKeys()).map(({ hash: _hash, ...key }) => key);
      const names = new Map((await storage.listProjects('all')).map((p) => [p.id, p.name]));
      return output(keys, keys.length ? keys.map((key) => keyLine(key, names)) : ['No keys yet.']);
    }
    case 'key revoke': {
      const key = (await storage.listKeys()).find(({ id }) => id === operand);
      if (!key) throw new CliError('Give the ID of a key from "bugtrail key list".');
      if (key.revokedAt !== null) throw new CliError('That key was revoked before.');
      if (!options.yes) {
        const answer = await terminal.confirm(
          `Revoke the ${key.type} key "${printable(key.name)}"? Apps using it stop working, and this cannot be undone.`,
        );
        if (answer === null) throw new CliError('Nobody can answer here. Pass --yes to go ahead.');
        if (!answer) throw new CliError('Stopped. The key still works.');
      }
      await storage.revokeKey(key.id, Date.now());
      return output({ id: key.id, revoked: true }, [
        key.type === 'ingest' ? 'Revoked. It stops working within a minute.' : 'Revoked.',
      ]);
    }
    case 'user invite': {
      if (!operand)
        throw new CliError('Give an email: bugtrail user invite you@example.com --owner');
      const known = await storage.findUserByEmail(operand.trim().toLowerCase());
      const { user, token } = known
        ? await renewInvitation(storage, { ...known, isOwner: known.isOwner || options.owner })
        : await inviteUser(storage, { email: operand, isOwner: options.owner }).catch((error) => {
            throw new CliError((error as Error).message);
          });
      const link = `${url ?? 'https://your-bugtrail-address'}/#/invite/${token}`;
      return output({ id: user.id, email: user.email, isOwner: user.isOwner, link }, [
        `${known ? 'New link' : 'Invited'} for ${printable(user.email)}${user.isOwner ? ', an owner' : ''}:`,
        '',
        `  ${link}`,
        '',
        'Whoever opens this link chooses the password, so send it privately. It works once, for 7 days.',
        ...(user.isOwner ? [] : ['They see no project until an admin adds them to one.']),
      ]);
    }
    case 'user list': {
      const users = (await storage.listUsers()).map(
        ({ id, email, name, isOwner, passwordHash }) => ({
          id,
          email,
          name,
          isOwner,
          isPending: passwordHash === null,
        }),
      );
      return output(
        users,
        users.length
          ? users.map((user) => {
              const notes = [user.isOwner && 'owner', user.isPending && 'invited'].filter(Boolean);
              return `${printable(user.email)}  ${printable(user.name)}${notes.length ? `  (${notes.join(', ')})` : ''}`;
            })
          : ['Nobody yet. Start with: bugtrail user invite you@example.com --owner'],
      );
    }
    case 'sourcemaps upload': {
      if (!operand) throw new CliError('Name the folder: bugtrail sourcemaps upload dist');
      const release = options.release?.trim();
      if (!release) {
        throw new CliError(
          'Add --release with the same text as `release` in init(), such as 1.0.0',
        );
      }
      if (release.length > 200) throw new CliError('--release can have at most 200 characters.');
      const project = await findProject(storage, options.project?.[0]);
      const { maps, skipped } = await readSourceMaps(resolve(context.cwd, operand));
      const uploadedAt = Date.now();
      for (const { file, parts } of maps) {
        const id = crypto.randomUUID();
        await storage.saveSourceMap({
          id,
          projectId: project.id,
          release,
          file,
          uploadedAt,
          parts,
        });
      }
      const files = maps.map(({ file }) => file);
      return output({ projectId: project.id, release, files, skipped }, [
        `Uploaded source maps for release ${printable(release)} of "${printable(project.name)}":`,
        ...files.map((file) => `  ${printable(file)}`),
        ...skipped.map(({ file, reason }) => `  Skipped ${printable(file)}: ${reason}`),
        '',
        'New errors from this release show your own files and lines. Earlier ones do not change.',
      ]);
    }
    case 'mappings upload': {
      if (!operand) {
        throw new CliError(
          'Name the file: bugtrail mappings upload app/build/outputs/mapping/release/mapping.txt',
        );
      }
      const release = options.release?.trim();
      if (!release) {
        throw new CliError("Add --release with your app's versionName, such as 1.0.0");
      }
      if (release.length > 200) throw new CliError('--release can have at most 200 characters.');
      const project = await findProject(storage, options.project?.[0]);
      const parts = await readR8Mapping(resolve(context.cwd, operand));
      await storage.saveSourceMap({
        id: crypto.randomUUID(),
        projectId: project.id,
        release,
        file: R8_FILE,
        uploadedAt: Date.now(),
        parts,
      });
      return output({ projectId: project.id, release }, [
        `Uploaded the R8 mapping for release ${printable(release)} of "${printable(project.name)}".`,
        '',
        'New errors from this release show your own classes and lines. Earlier ones do not change.',
        'It is listed and deleted with: bugtrail sourcemaps list and sourcemaps delete',
      ]);
    }
    case 'sourcemaps list': {
      const project = await findProject(storage, options.project?.[0]);
      const releases = await storage.listSourceMaps(project.id);
      return output(
        releases,
        releases.length
          ? releases.map(
              ({ release, files, bytes }) =>
                `${printable(release)}  ${files} ${files === 1 ? 'file' : 'files'}, ${Math.ceil(bytes / 1024)} KB`,
            )
          : [
              'No source maps yet. Add some with: bugtrail sourcemaps upload <folder> --release <name>',
            ],
      );
    }
    case 'sourcemaps delete': {
      if (!operand) throw new CliError('Name the release: bugtrail sourcemaps delete 1.0.0');
      const project = await findProject(storage, options.project?.[0]);
      const files = await storage.deleteSourceMaps(project.id, operand);
      if (files === 0) throw new CliError(`There are no source maps for release "${operand}".`);
      return output({ files }, [`Deleted the source maps of release ${printable(operand)}.`]);
    }
    case 'issues': {
      const project = await findProject(storage, operand);
      const { items } = await storage.listIssues(project.id, { limit: 50 });
      return output(
        items,
        items.length
          ? items.map((issue) => {
              const title = printable(`${issue.type}: ${issue.message}`);
              const place = issue.culprit ? `  in ${printable(issue.culprit, 60)}` : '';
              const seen = new Date(issue.lastSeen).toISOString().slice(0, 16).replace('T', ' ');
              return `${String(issue.eventCount).padStart(6)}x  ${seen}  ${title}${place}`;
            })
          : [`No issues in "${printable(project.name)}".`],
      );
    }
  }
}

const expiry = ({ expiresAt }: Pick<KeyRecord, 'expiresAt'>) =>
  `on ${new Date(expiresAt ?? 0).toISOString().slice(0, 10)}`;

function keyLine(key: Omit<KeyRecord, 'hash'>, projectNames: Map<string, string>): string {
  const projects = key.projectIds.map((id) => printable(projectNames.get(id) ?? id)).join(', ');
  const state =
    key.revokedAt !== null
      ? '  (revoked)'
      : key.expiresAt === null
        ? ''
        : `  (${key.expiresAt <= Date.now() ? 'expired' : 'expires'} ${expiry(key)})`;
  const origins = key.allowedOrigins ? `  from ${key.allowedOrigins.join(', ')}` : '';
  const apps = key.allowedApps ? `  for ${key.allowedApps.join(', ')}` : '';
  return `${key.id}  ${key.type.padEnd(6)}  ${printable(key.name)}  ${projects}${origins}${apps}${state}`;
}

function checkApps(apps: string[]): void {
  const wrong = apps.find((app) => !isPackageName(app));
  if (wrong !== undefined) {
    throw new CliError(`"${wrong}" is not a package name. Use a form like com.example.shop`);
  }
}

function checkOrigins(origins: string[]): void {
  const wrong = origins.find((origin) => !isOrigin(origin));
  if (wrong !== undefined) {
    throw new CliError(`"${wrong}" is not an origin. Use a form like https://shop.example.com`);
  }
}

/** Without an ID, the only project there is. */
async function findProject(storage: StorageAdapter, id: string | undefined): Promise<Project> {
  const projects = await storage.listProjects('all');
  const project = id === undefined ? projects[0] : projects.find((p) => p.id === id);
  if (id === undefined && projects.length > 1) {
    throw new CliError(
      'There are several projects. Give the ID of one from "bugtrail project list".',
    );
  }
  if (!project) {
    throw new CliError(id === undefined ? 'There are no projects yet.' : `No project "${id}".`);
  }
  return project;
}
