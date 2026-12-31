import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from './run.js';

/** Encrypts the addresses and passwords of alert channels. The Workers runtime reads it by this name. */
const NAME = 'BUGTRAIL_SECRET';
const newSecret = () => randomBytes(32).toString('base64url');

/** Null when Cloudflare did not say, such as before the first deployment. */
export async function hasSecret({ wrangler }: Context): Promise<boolean | null> {
  const { code, stdout } = await wrangler.capture(['secret', 'list', '--format', 'json']);
  if (code !== 0) return null;
  try {
    return (JSON.parse(stdout) as { name: string }[]).some(({ name }) => name === NAME);
  } catch {
    return null;
  }
}

/**
 * Creates the secret on Cloudflare if it is missing. An existing one always stays: with another one,
 * nothing that it encrypted could be read again. The secret itself is never shown.
 */
export async function ensureSecret(context: Context): Promise<string> {
  const known = await hasSecret(context);
  if (known) return `The secret ${NAME} is there already.`;
  const again = 'Alerts need it; to try again, run "bugtrail secret --remote".';
  if (known === null) return `Could not check the secret ${NAME}. ${again}`;
  const { code } = await context.wrangler.capture(['secret', 'put', NAME], newSecret());
  return code === 0
    ? `Created the secret ${NAME}, which encrypts the addresses and passwords of your alerts.`
    : `Could not create the secret ${NAME}. ${again}`;
}

/** The same for the local database. Wrangler reads this file, and it must not be committed. */
export function ensureLocalSecret(cwd: string): string {
  const file = join(cwd, '.dev.vars');
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (new RegExp(`^${NAME}\\s*=`, 'm').test(before)) return `${NAME} is in .dev.vars already.`;
  const gap = before === '' || before.endsWith('\n') ? '' : '\n';
  writeFileSync(file, `${before}${gap}${NAME}=${newSecret()}\n`);
  return `Added ${NAME} to .dev.vars. Keep that file out of Git, and restart "wrangler dev".`;
}
