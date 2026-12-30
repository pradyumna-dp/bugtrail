export type Ask = (question: string) => Promise<string>;

const INTRO = `
How much can the database hold? Figures assume 2 KB per event, kept for 30 days.
  1) Cloudflare free plan   500 MB, about 250,000 events (8,300 a day)
  2) Cloudflare paid plan   10 GB, about 5 million events (165,000 a day)
The free plan also allows 100,000 written rows a day, and one event writes several.
Prices: https://developers.cloudflare.com/d1/platform/pricing/`;

const WHEN_FULL = `
What should happen when the database is nearly full?
  1) Delete the oldest events   New errors keep arriving. Issues and their counts stay.
  2) Refuse new events          Stored events stay until they expire. New ones are lost.`;

/** Asks what the flags did not say, and returns it as flags. */
export async function askForChoices(args: string[], ask: Ask): Promise<string[]> {
  const given = (flag: string) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));
  const choose = async (intro: string, first: string, second: string) => {
    let question = `${intro}\nChoose 1 or 2 [1]: `;
    for (;;) {
      const answer = (await ask(question)).trim();
      if (answer === '' || answer === '1') return first;
      if (answer === '2') return second;
      question = 'Type 1 or 2: ';
    }
  };

  const flags: string[] = [];
  if (!given('--plan')) flags.push('--plan', await choose(INTRO, 'free', 'paid'));
  if (!given('--when-full')) {
    flags.push('--when-full', await choose(WHEN_FULL, 'delete-oldest', 'refuse'));
  }
  return flags;
}
