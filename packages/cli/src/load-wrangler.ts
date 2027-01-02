import { createRequire } from 'node:module';
import { join } from 'node:path';
import { CliError } from './error.js';

type Wrangler = typeof import('wrangler');

/** Loaded when needed, because whoever runs Bugtrail on a server has no use for it. */
export function loadWrangler(): Wrangler {
  for (const from of [import.meta.url, join(process.cwd(), 'package.json')]) {
    try {
      return createRequire(from)('wrangler') as Wrangler;
    } catch (error) {
      if ((error as { code?: string }).code !== 'MODULE_NOT_FOUND') throw error;
    }
  }
  throw new CliError("wrangler is not installed here. Run your package manager's install first.");
}
