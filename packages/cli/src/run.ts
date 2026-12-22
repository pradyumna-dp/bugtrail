import { parseArgs } from 'node:util';
import {
  createKey,
  createProject,
  inviteUser,
  isOrigin,
  type KeyRecord,
  type Project,
  renewInvitation,
  SchemaOutdatedError,
  type StorageAdapter,
} from 'bugtrail-core';
import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { readProject, readServiceUrl } from './config.js';
import type { openDatabase } from './database.js';
import { deploy } from './deploy.js';
import { CliError } from './error.js';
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
  project list
  key create --project <id>      Create one more key
  key list
  key revoke <key id>
  user invite <email>            Print a link to create or reset a login
  user list
  issues [project id]            List a project's issues, last seen first

Options
  --remote           Use the real database on Cloudflare; without it, the local one
  --origin <origin>  Web origin that may use the ingest key; repeat it for several
  --type <type>      ingest (default) or read, for key create
  --name <name>      A name to recognise the key by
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
  project?: string | undefined;
  type?: string | undefined;
  name?: string | undefined;
}

export async function run(args: string[], context: Context): Promise<void> {
  const { terminal } = context;
  const { values, positionals } = parse(args);
  const [first, second, ...rest] = positionals;
  if (values.help || !first) return terminal.print(HELP);

  const options: Options = values;
  const command = ['project', 'key', 'user'].includes(first)
    ? `${first} ${second ?? ''}`.trim()
    : first;
  const operands = command === first ? positionals.slice(1) : rest;
  const limit = OPERANDS[command];
  if (limit === undefined) throw new CliError(`Unknown command "${command}".\n\n${HELP}`);
  if (operands.length > limit) {
    throw new CliError(`Unexpected "${operands[limit]}". Put quotes around a name with spaces.`);
  }

  const project = readProject(context.cwd);
  if (command === 'deploy') return deploy(project, context, options.yes);

  const { db, close } = await context.openDatabase(project, options.remote);
  try {
    if (command === 'migrate') {
      const { applied } = await migrate(db);
      return terminal.print(
        applied.length ? `Applied ${applied.join(', ')}` : 'The database is up to date.',
      );
    }
    const storage = d1Storage(db);
    await storage.checkSchema();
    await manage(command, operands[0], storage, options, context);
  } catch (error) {
    if (!(error instanceof SchemaOutdatedError)) throw error;
    const fix = options.remote ? 'bugtrail deploy' : 'bugtrail migrate';
    throw new CliError(`The database is not up to date. Run "${fix}" first.`);
  } finally {
    await close();
  }
}

/** Every command, with the most operands it takes. */
const OPERANDS: Record<string, number> = {
  deploy: 0,
  migrate: 0,
  'project create': 1,
  'project list': 0,
  'key create': 0,
  'key list': 0,
  'key revoke': 1,
  'user invite': 1,
  'user list': 0,
  issues: 1,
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
        project: { type: 'string' },
        type: { type: 'string' },
        name: { type: 'string' },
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
  options: Options,
  context: Context,
): Promise<void> {
  const { terminal } = context;
  const output = (value: unknown, lines: string[]) =>
    terminal.print(options.json ? JSON.stringify(value, null, 2) : lines.join('\n'));
  const url = options.remote ? readServiceUrl(context.cwd) : LOCAL_URL;

  switch (command) {
    case 'project create': {
      if (!operand) throw new CliError('Name the project: bugtrail project create "My app"');
      checkOrigins(options.origin);
      const project = await createProject(storage, { name: operand });
      const projectIds = [project.id];
      const ingest = await createKey(storage, {
        type: 'ingest',
        name: options.name ?? 'web',
        projectIds,
        ...(options.origin.length > 0 && { allowedOrigins: options.origin }),
      });
      const read = await createKey(storage, { type: 'read', name: 'read', projectIds });
      return output({ project, ingestKey: ingest.key, readKey: read.key, url: url ?? null }, [
        `Created "${printable(project.name)}" (${project.id})`,
        '',
        `Ingest key, public:  ${ingest.key}`,
        `Read key, secret:    ${read.key}`,
        '',
        'The read key is not shown again, so save it now.',
        ...(options.origin.length === 0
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
      if (type !== 'ingest' && type !== 'read')
        throw new CliError('--type must be ingest or read.');
      if (type === 'read' && options.origin.length > 0) {
        throw new CliError('--origin only applies to ingest keys.');
      }
      checkOrigins(options.origin);
      const project = await findProject(storage, options.project);
      const { key, record } = await createKey(storage, {
        type,
        name: options.name ?? type,
        projectIds: [project.id],
        ...(options.origin.length > 0 && { allowedOrigins: options.origin }),
      });
      return output({ id: record.id, key }, [
        `Created the ${type} key ${record.id} for "${printable(project.name)}":`,
        '',
        `  ${key}`,
        ...(type === 'read' ? ['', 'It is not shown again.'] : []),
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

function keyLine(key: Omit<KeyRecord, 'hash'>, projectNames: Map<string, string>): string {
  const projects = key.projectIds.map((id) => printable(projectNames.get(id) ?? id)).join(', ');
  const state = key.revokedAt === null ? '' : '  (revoked)';
  const origins = key.allowedOrigins ? `  from ${key.allowedOrigins.join(', ')}` : '';
  return `${key.id}  ${key.type.padEnd(6)}  ${printable(key.name)}  ${projects}${origins}${state}`;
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
