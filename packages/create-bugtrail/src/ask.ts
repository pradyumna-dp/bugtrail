import { DATABASES, type DatabaseName } from './databases.js';
import { SERVER_DATABASES, type ServerDatabase } from './server.js';

export type Ask = (question: string) => Promise<string>;

const PLACE = `
Where should Bugtrail run?
  1) Cloudflare   Nothing to look after, and free to begin with. The usual choice.
  2) Docker       On a server of your own, with its own database.
  3) Node.js      On a server of your own, without Docker.`;

const SERVER_NAMES: ServerDatabase[] = ['sqlite', 'postgres', 'mysql', 'turso'];
const SERVER_WHERE = `
Where should errors be stored?
${SERVER_NAMES.map((name, i) => `  ${i + 1}) ${SERVER_DATABASES[name].about}`).join('\n')}`;

const NAMES: DatabaseName[] = ['d1', 'postgres', 'mysql', 'turso'];
const WHERE = `
Where should errors be stored?
${NAMES.map((name, i) => `  ${i + 1}) ${DATABASES[name].about}`).join('\n')}`;

const PLAN = `
How much can the database hold? Figures assume 2 KB per event, kept for 30 days.
  1) Cloudflare free plan   500 MB, about 250,000 events (8,300 a day)
  2) Cloudflare paid plan   10 GB, about 5 million events (165,000 a day)
The free plan also allows 100,000 written rows a day, and one event writes several.
Prices: https://developers.cloudflare.com/d1/platform/pricing/`;

const SIZE = `
How many GB may errors take in your database? One GB is about 500,000 events of 2 KB each.
Choose less than your database has room for.`;
const HYPERDRIVE = `
On Cloudflare's free plan, the connection to your database allows 100,000 queries a day. One event
takes several, and so does each page of the dashboard.`;

const WHEN_FULL = `
What should happen when the database is nearly full?
  1) Delete the oldest events   New errors keep arriving. Issues and their counts stay.
  2) Refuse new events          Stored events stay until they expire. New ones are lost.`;

/** Asks what the flags did not say, and returns it as flags. */
export async function askForChoices(args: string[], ask: Ask): Promise<string[]> {
  const given = (flag: string) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));
  const givenValue = (flag: string) => {
    const at = args.findIndex((arg) => arg === flag || arg.startsWith(`${flag}=`));
    return args[at] === flag ? args[at + 1] : args[at]?.slice(flag.length + 1);
  };
  const choose = async <T extends string>(intro: string, choices: T[]): Promise<T> => {
    const numbers = choices.map((_, i) => i + 1);
    const list = `${numbers.slice(0, -1).join(', ')} or ${numbers.at(-1)}`;
    let question = `${intro}\nChoose ${list} [1]: `;
    for (;;) {
      const answer = (await ask(question)).trim() || '1';
      const choice = /^\d$/.test(answer) ? choices[Number(answer) - 1] : undefined;
      if (choice) return choice;
      question = `Type ${list}: `;
    }
  };

  const flags: string[] = [];
  let place = given('--on') ? givenValue('--on') : undefined;
  // These say it already: a database or a plan on Cloudflare was the only choice for long.
  if (!place && !['--database', '--plan', '--queue'].some(given)) {
    place = await choose(PLACE, ['cloudflare', 'docker', 'node']);
    flags.push('--on', place);
  }
  const isServer = place === 'docker' || place === 'node';
  let database = given('--database') ? givenValue('--database') : undefined;
  if (place === 'docker') database = 'postgres';
  if (place === 'node' && !database) {
    database = await choose(SERVER_WHERE, SERVER_NAMES);
    flags.push('--database', database);
  }
  // Whoever names a Cloudflare plan means D1.
  if (!database && !given('--plan')) {
    database = await choose(WHERE, NAMES);
    flags.push('--database', database);
  }
  if (database === undefined || database === 'd1') {
    if (!given('--plan')) flags.push('--plan', await choose(PLAN, ['free', 'paid']));
  } else if (!given('--size')) {
    let question = `${isServer || database === 'turso' ? '' : HYPERDRIVE}${SIZE}\nGB [1]: `;
    for (;;) {
      const answer = (await ask(question)).trim().replace(',', '.') || '1';
      if (/^\d+(\.\d+)?$/.test(answer) && Number(answer) >= 0.05) {
        flags.push('--size', answer);
        break;
      }
      question = 'Type a number of GB, such as 1 or 0.5: ';
    }
  }
  if (!given('--when-full')) {
    flags.push('--when-full', await choose(WHEN_FULL, ['delete-oldest', 'refuse']));
  }
  return flags;
}
