#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { createBridge } from './bridge.js';

const { BUGTRAIL_URL: url, BUGTRAIL_AGENT_KEY: key } = process.env;
if (!url || !key) {
  // Standard output carries the protocol, so problems go to standard error.
  console.error(
    'Set BUGTRAIL_URL to the address of your Bugtrail, and BUGTRAIL_AGENT_KEY to an agent key.',
  );
  process.exit(1);
}

const forward = createBridge({ url, key });
const running = new Set<Promise<void>>();
const input = createInterface({ input: process.stdin });
input.on('line', (line) => {
  const work = forward(line).then((answer) => {
    if (answer !== null) process.stdout.write(`${answer}\n`);
  });
  running.add(work);
  void work.finally(() => running.delete(work));
});
input.on('close', () => void Promise.all(running));
