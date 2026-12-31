import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { PLACEHOLDER_ID, type ProjectConfig, writeDatabaseId, writeServiceUrl } from './config.js';
import { CliError } from './error.js';
import type { Context } from './run.js';
import { ensureSecret, hasSecret } from './secret.js';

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
  const isNew = project.database.id === PLACEHOLDER_ID;
  const existingId = isNew ? await findDatabase(project.database.name, context) : undefined;
  const missingQueues = [];
  for (const queue of project.queues) {
    if ((await wrangler.capture(['queues', 'info', queue])).code !== 0) missingQueues.push(queue);
  }

  // A Worker that does not exist yet has no secrets to list.
  const needsSecret = !(await hasSecret(context));

  const steps = [
    ...(isNew && !existingId ? [`create the D1 database "${project.database.name}"`] : []),
    ...(existingId ? [`use the existing D1 database "${project.database.name}"`] : []),
    ...missingQueues.map((queue) => `create the queue "${queue}"`),
    'apply any missing Bugtrail migrations to the database',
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

  if (isNew) {
    const id = existingId ?? (await createDatabase(project.database.name, context));
    writeDatabaseId(project, id);
    project.database.id = id;
  }
  for (const queue of missingQueues) {
    await expectSuccess(
      ['queues', 'create', queue],
      `Could not create the queue "${queue}"`,
      context,
    );
  }

  // Before the new code, which refuses to run on an older schema. The code still running copes,
  // because migrations only ever add.
  let hasUsers: boolean;
  const { db, close } = await context.openDatabase(project, true);
  try {
    const { applied } = await migrate(db);
    terminal.print(
      applied.length ? `Applied ${applied.join(', ')}` : 'The database is up to date.',
    );
    hasUsers = (await d1Storage(db).listUsers()).length > 0;
  } finally {
    await close();
  }

  const url = await wrangler.deploy();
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
      terminal.print('The health check passed.');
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
