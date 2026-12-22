#!/usr/bin/env node
import { openDatabase } from './database.js';
import { CliError, run } from './run.js';
import { terminal } from './terminal.js';
import { projectWrangler } from './wrangler.js';

const cwd = process.cwd();
try {
  await run(process.argv.slice(2), { cwd, terminal, openDatabase, wrangler: projectWrangler(cwd) });
} catch (error) {
  // An expected problem needs its message only; anything else is a bug and needs the stack.
  console.error(error instanceof CliError ? `Error: ${error.message}` : error);
  process.exitCode = 1;
}
