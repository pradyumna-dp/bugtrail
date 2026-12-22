#!/usr/bin/env node
import { CreateError, create } from './create.js';

try {
  console.log(create(process.argv.slice(2), process.cwd()));
} catch (error) {
  console.error(error instanceof CreateError ? `Error: ${error.message}` : error);
  process.exitCode = 1;
}
