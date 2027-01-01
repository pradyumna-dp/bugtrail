import {
  type Database,
  HYPERDRIVE_PLACEHOLDER,
  PLACEHOLDER_ID,
  type ProjectConfig,
  writeDatabaseId,
  writeServiceUrl,
} from './config.js';
import { tursoSecrets } from './database.js';
import { CliError } from './error.js';
import type { Context } from './run.js';
import { ensureSecret, hasSecret } from './secret.js';
import { serverAddress } from './server-database.js';

const HEALTH_TRIES = 60;

interface Account {
  name: string;
  id: string;
}

/** The first deployment and every upgrade. Each step can be repeated after a failure. */
export async function deploy(project: ProjectConfig, context: Context, yes: boolean) {
  const { terminal, wrangler } = context;
  if (project.isMounted) {
    throw new CliError(
      [
        'Bugtrail is part of your own Worker here, so deploy it the way you deploy your app.',
        'To upgrade Bugtrail, update its packages and then run:',
        '  npx bugtrail init               copies the new web interface',
        '  npx bugtrail migrate --remote',
        '  npx wrangler deploy',
      ].join('\n'),
    );
  }
  const account = await findAccount(project, context);
  // Each database as if it were the only one. The main one is first.
  const databases = [
    { name: null, project, ...(await prepareDatabase(project, context)) },
  ] as (Preparation & { name: string | null; project: ProjectConfig })[];
  for (const [name, database] of project.others) {
    const own = { ...project, database };
    databases.push({ name, project: own, ...(await prepareDatabase(own, context)) });
  }
  const missingQueues = [];
  for (const queue of project.queues) {
    if ((await wrangler.capture(['queues', 'info', queue])).code !== 0) missingQueues.push(queue);
  }

  // A Worker that does not exist yet has no secrets to list.
  const needsSecret = !(await hasSecret(context));

  const steps = [
    ...databases.flatMap(({ name, steps }) =>
      steps.map((step) => (name === null ? step : `${step}, for "${name}"`)),
    ),
    ...missingQueues.map((queue) => `create the queue "${queue}"`),
    `apply any missing Bugtrail migrations to ${databases.length > 1 ? `all ${databases.length} databases` : 'the database'}`,
    `deploy the Worker "${project.name}" to a public address`,
    ...(needsSecret ? ['create a secret that encrypts the addresses and passwords of alerts'] : []),
  ];
  terminal.print(`On the Cloudflare account ${account}, this will:`);
  for (const step of steps) terminal.print(`  - ${step}`);
  if (!yes) {
    const answer = await terminal.confirm('Continue?');
    if (answer === null) throw new CliError('Nobody can answer here. Pass --yes to go ahead.');
    if (!answer) throw new CliError('Stopped. Nothing was changed.');
  }

  for (const database of databases) await database.create?.();
  for (const queue of missingQueues) {
    await expectSuccess(
      ['queues', 'create', queue],
      `Could not create the queue "${queue}"`,
      context,
    );
  }

  // Before the new code, which refuses to run on an older schema. The code still running copes,
  // because migrations only ever add.
  let hasUsers = false;
  for (const database of databases) {
    const { storage, migrate, close } = await context.openDatabase(database.project, true);
    try {
      const { applied } = await migrate();
      terminal.print(migrated(applied, database.name));
      if (database.name === null) hasUsers = (await storage.listUsers()).length > 0;
    } finally {
      await close();
    }
  }

  for (const database of databases) await database.connect?.();
  const url = await wrangler.deploy(Object.assign({}, ...databases.map(({ secrets }) => secrets)));
  if (needsSecret) terminal.print(await ensureSecret(context));
  if (!url) {
    terminal.print('Deployed, but the Worker has no address of its own. Check its routes.');
    return;
  }
  writeServiceUrl(context.cwd, url);
  await waitUntilHealthy(url, context);
  terminal.print(`\nBugtrail is running at ${url}`);
  if (hasUsers) return;
  terminal.print('Next, create your login: bugtrail user invite you@example.com --owner --remote');
}

export const migrated = (applied: string[], name: string | null) =>
  `${name === null ? '' : `${name}: `}${
    applied.length > 0 ? `Applied ${applied.join(', ')}` : 'The database is up to date.'
  }`;

interface Preparation {
  /** What to tell the person before anything happens. */
  steps: string[];
  /** Before the migrations, which need a database. */
  create?: () => Promise<void>;
  /** After them: by then it is known that the address works. */
  connect?: () => Promise<void>;
  secrets?: Record<string, string>;
}

/** Looks at what is there, and changes nothing yet. */
async function prepareDatabase(project: ProjectConfig, context: Context): Promise<Preparation> {
  const { database } = project;
  if (database.kind === 'turso') {
    return {
      steps: ['give the address and the token of your Turso database to the Worker, as secrets'],
      secrets: tursoSecrets(project),
    };
  }
  if (database.kind === 'server') return prepareHyperdrive(project, database, context);
  if (database.kind !== 'd1') return { steps: [] };

  if (database.id !== PLACEHOLDER_ID) return { steps: [] };
  const existingId = await findDatabase(database.name, context);
  return {
    steps: [
      existingId
        ? `use the existing D1 database "${database.name}"`
        : `create the D1 database "${database.name}"`,
    ],
    async create() {
      database.id = existingId ?? (await createDatabase(database.name, context));
      writeDatabaseId(project, database.binding, database.id);
    },
  };
}

async function prepareHyperdrive(
  project: ProjectConfig,
  database: Extract<Database, { kind: 'server' }>,
  context: Context,
): Promise<Preparation> {
  const { url, engine, shown, isLocal } = serverAddress(project, true);
  if (isLocal) {
    throw new CliError(
      `Cloudflare cannot reach a database on your own computer (${shown}). Use one that it can reach from the internet.`,
    );
  }
  const name = `bugtrail-${project.name}${database.suffix.toLowerCase().replaceAll('_', '-')}`;
  // Cached answers would be a minute old, also to the question whether an event was stored.
  const options = [`--connection-string=${connectionString(url)}`, '--caching-disabled'];
  const hide = (text: string) =>
    [connectionString(url), url.password, decoded(url.password)]
      .filter(Boolean)
      .reduce((clean, secret) => clean.replaceAll(secret, '…'), text);
  const isNew = database.id === HYPERDRIVE_PLACEHOLDER;
  // A first attempt that failed halfway can have left one behind.
  const existingId = isNew ? await findHyperdrive(name, context) : undefined;
  return {
    steps: [
      isNew && !existingId
        ? `connect Cloudflare to your ${engine} database at ${shown}, through Hyperdrive`
        : `give the address of your ${engine} database at ${shown} to Hyperdrive again`,
    ],
    async connect() {
      const known = existingId ?? (isNew ? undefined : database.id);
      const args = known ? ['update', known] : ['create', name];
      const { code, stdout } = await context.wrangler.capture(['hyperdrive', ...args, ...options]);
      const id = known ?? /\b[0-9a-f]{32}\b/.exec(stdout)?.[0];
      if (code !== 0 || !id) {
        throw new CliError(
          `Could not connect Cloudflare to the database at ${shown}:\n  ${hide(reasonOf(stdout))}\nIts firewall has to let Cloudflare in, not only this computer, and it has to take encrypted connections. Nothing was deployed; run this again after you changed that.`,
        );
      }
      if (isNew) writeDatabaseId(project, database.binding, id, HYPERDRIVE_PLACEHOLDER);
      database.id = id;
    },
  };
}

/** What Wrangler calls the error, without its banner, colours and where it keeps its log. */
export function reasonOf(output: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the colours of a terminal
  const plain = output.replace(/\x1b\[[\d;]*m/g, '');
  const error = plain.slice(Math.max(0, plain.lastIndexOf('[ERROR]')));
  const lines = error
    .replace('[ERROR]', '')
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        line && !/^(If you think this is a bug|🪵|A request to the Cloudflare API)/u.test(line),
    );
  return lines.join('\n  ');
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** What only the packages on this computer understand would make Hyperdrive refuse the address. */
function connectionString(url: URL): string {
  const clean = new URL(url);
  clean.search = '';
  return clean.href;
}

async function findHyperdrive(name: string, context: Context): Promise<string | undefined> {
  const list = await expectSuccess(['hyperdrive', 'list'], 'Could not list Hyperdrive', context);
  const line = list.split('\n').find((row) => row.split(/[│|\s]+/).includes(name));
  return line && /\b[0-9a-f]{32}\b/.exec(line)?.[0];
}

async function expectSuccess(args: string[], problem: string, { wrangler }: Context) {
  const { code, stdout } = await wrangler.capture(args);
  if (code !== 0) throw new CliError(`${problem}:\n${stdout.trim()}`);
  return stdout;
}

async function findAccount(project: ProjectConfig, context: Context): Promise<string> {
  const { code, stdout } = await context.wrangler.capture(['whoami', '--json']);
  if (code !== 0) {
    throw new CliError('You are not logged in to Cloudflare. Run "npx wrangler login" first.');
  }
  const { accounts = [] } = JSON.parse(stdout) as { accounts?: Account[] };
  const chosen = project.accountId ?? process.env.CLOUDFLARE_ACCOUNT_ID;
  if (chosen) return accounts.find((account) => account.id === chosen)?.name ?? chosen;
  if (accounts.length === 1 && accounts[0]) return accounts[0].name;
  throw new CliError(
    [
      'Your login has several Cloudflare accounts, or none. Add one to wrangler.toml, at the top:',
      ...accounts.map(({ name, id }) => `  account_id = "${id}" # ${name}`),
    ].join('\n'),
  );
}

async function findDatabase(name: string, context: Context): Promise<string | undefined> {
  const list = await expectSuccess(['d1', 'list', '--json'], 'Could not list databases', context);
  const databases = JSON.parse(list) as { name: string; uuid: string }[];
  return databases.find((database) => database.name === name)?.uuid;
}

async function createDatabase(name: string, context: Context): Promise<string> {
  await expectSuccess(['d1', 'create', name], `Could not create the database "${name}"`, context);
  const id = await findDatabase(name, context);
  if (!id) throw new CliError(`Created "${name}", but Cloudflare does not list it yet. Try again.`);
  return id;
}

/**
 * Until a new workers.dev address is ready, Cloudflare answers it with a page of its own. Only
 * Bugtrail answers with JSON, so anything else means waiting longer.
 */
async function waitUntilHealthy(
  url: string,
  { terminal, fetch = globalThis.fetch, wait }: Context,
) {
  for (let i = 0; i < HEALTH_TRIES; i++) {
    const answer = await askHealth(url, fetch);
    if (answer?.ok) {
      const { unavailableDatabases = 0 } = JSON.parse(answer.text) as Health;
      terminal.print(
        unavailableDatabases === 0
          ? 'The health check passed.'
          : `Bugtrail works, but ${unavailableDatabases} of its databases did not answer it. The health page shows which.`,
      );
      return;
    }
    if (answer) {
      throw new CliError(`Deployed to ${url}, but Bugtrail reports a problem: ${answer.text}`);
    }
    if (i === 0) terminal.print('Waiting for the address to answer. A new one can take a minute.');
    await (wait ?? sleep)(2000);
  }
  throw new CliError(
    `Deployed, but ${url} does not answer yet. Open ${url}/healthz in a few minutes; it should show {"status":"ok"}.`,
  );
}

interface Health {
  unavailableDatabases?: number;
}

/** Returns null when the answer did not come from Bugtrail. */
async function askHealth(url: string, fetch: typeof globalThis.fetch) {
  try {
    const response = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(10_000) });
    const fromBugtrail = response.headers.get('content-type')?.startsWith('application/json');
    return fromBugtrail ? { ok: response.ok, text: await response.text() } : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
