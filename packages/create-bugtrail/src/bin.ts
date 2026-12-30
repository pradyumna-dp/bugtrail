#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { askForChoices } from './ask.js';
import { CreateError, check, create } from './create.js';

try {
  const args = process.argv.slice(2);
  // A script has nobody to answer, so it gets the defaults.
  if (process.stdin.isTTY && process.stdout.isTTY && check(args, process.cwd())) {
    const readline = createInterface({ input: process.stdin, output: process.stdout });
    try {
      args.push(...(await askForChoices(args, (question) => readline.question(question))));
    } finally {
      readline.close();
    }
  }
  console.log(create(args, process.cwd()));
} catch (error) {
  console.error(error instanceof CreateError ? `Error: ${error.message}` : error);
  process.exitCode = 1;
}
