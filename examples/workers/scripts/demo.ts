// Fills the local database with two weeks of made-up errors, to look at the web interface with.
// Usage: pnpm demo [folder for the database]
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import {
  createKey,
  createProject,
  inviteUser,
  type Platform,
  type RecordEventInput,
  renewInvitation,
  type StackFrame,
} from 'bugtrail-core';
import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { getPlatformProxy } from 'wrangler';

const HOUR = 3_600_000;
const DAYS = 14;
const EMAIL = 'demo@example.com';

interface Example {
  type: string;
  message: string;
  platform: Platform;
  releases: string[];
  frames: StackFrame[];
  /** Events an hour, given how many hours ago it was. */
  rate(hoursAgo: number): number;
}

const site = 'https://shop.example.com/assets';
const EXAMPLES: Example[] = [
  {
    type: 'TypeError',
    message:
      "Cannot read properties of undefined (reading 'total') while recalculating the order summary after a discount code was removed from a cart that had already been submitted by another open browser tab",
    platform: 'web',
    releases: ['4.12.0'],
    frames: [
      { function: 'recalculate', file: `${site}/cart/summary.js`, line: 142, column: 18 },
      { function: 'onDiscountRemoved', file: `${site}/cart/discount.js`, line: 58, column: 7 },
      { function: 'dispatch', file: `${site}/node_modules/redux/redux.js`, line: 297, column: 20 },
      { function: 'handleClick', file: `${site}/cart/panel.js`, line: 33, column: 5 },
      { function: 'callCallback', file: `${site}/node_modules/react-dom/react-dom.js`, line: 4164 },
      {
        function: 'invokeGuarded',
        file: `${site}/node_modules/react-dom/react-dom.js`,
        line: 4213,
      },
      {
        function: 'batchedUpdates',
        file: `${site}/node_modules/react-dom/react-dom.js`,
        line: 8903,
      },
    ],
    rate: (hoursAgo) => (hoursAgo < 20 ? 4 : 0),
  },
  {
    type: 'java.lang.NullPointerException',
    message: 'User.getProfile() returned null',
    platform: 'android',
    releases: ['4.10.2', '4.11.0', '4.12.0'],
    frames: [
      { function: 'com.example.shop.ProfileScreen.render', file: 'ProfileScreen.kt', line: 88 },
      { function: 'com.example.shop.MainActivity.onResume', file: 'MainActivity.kt', line: 41 },
      { function: 'android.app.Activity.performResume', file: 'Activity.java', line: 8182 },
    ],
    rate: (hoursAgo) => (hoursAgo % 5 === 0 ? 1 : 0),
  },
  {
    type: 'TimeoutError',
    message: 'Upstream did not respond within 30000 ms',
    platform: 'node',
    releases: ['api-218'],
    frames: [
      { function: 'fetchRates', file: '/app/src/shipping/rates.ts', line: 51, column: 11 },
      { function: 'process.processTicksAndRejections', file: 'node:internal/process/task_queues' },
    ],
    rate: (hoursAgo) => (hoursAgo % 24 < 3 ? 1 : 0),
  },
  {
    type: 'SyntaxError',
    message: 'Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON',
    platform: 'web',
    releases: ['4.11.0', '4.12.0'],
    frames: [{ function: 'loadCatalog', file: `${site}/catalog.js`, line: 27, column: 9 }],
    rate: (hoursAgo) => (hoursAgo > 100 && hoursAgo % 6 === 0 ? 1 : 0),
  },
  {
    type: 'RangeError',
    message: 'Invalid currency code : EURO',
    platform: 'web',
    releases: ['4.12.0'],
    frames: [{ function: 'formatPrice', file: `${site}/price.js`, line: 12, column: 14 }],
    rate: (hoursAgo) => (hoursAgo === 5 || hoursAgo === 60 ? 2 : 0),
  },
];

const configPath = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
const folder = process.argv[2];
const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
  configPath,
  ...(folder && { persist: { path: `${folder}/v3` } }),
});
await migrate(env.DB);
const storage = d1Storage(env.DB);

const shop = await createProject(storage, { name: 'Shop' });
await createProject(storage, { name: 'Warehouse' });
await createKey(storage, { type: 'ingest', name: 'web', projectIds: [shop.id] });

const now = Date.now();
let sequence = 0;
const inputs: RecordEventInput[] = [];
for (const example of EXAMPLES) {
  const { frames, message, platform, releases, type } = example;
  const id = crypto.randomUUID().replaceAll('-', '');
  const top = frames[0];
  for (let hoursAgo = DAYS * 24 - 1; hoursAgo >= 0; hoursAgo--) {
    for (let i = 0; i < example.rate(hoursAgo); i++) {
      sequence += 1;
      const at = now - hoursAgo * HOUR - ((sequence * 7919) % HOUR);
      const step = Math.floor(((DAYS * 24 - 1 - hoursAgo) / (DAYS * 24)) * releases.length);
      const eventId = crypto.randomUUID();
      inputs.push({
        issue: {
          id,
          fingerprint: id,
          type,
          message,
          culprit: `${top?.function} (${top?.file?.split('/').pop()})`,
        },
        event: {
          id: eventId,
          projectId: shop.id,
          occurredAt: at,
          receivedAt: at,
          payload: {
            eventId,
            timestamp: new Date(at).toISOString(),
            platform,
            release: releases[step] ?? '',
            environment: sequence % 11 === 0 ? 'staging' : 'production',
            userId: `user-${sequence % 37}`,
            error: { type, message, frames },
            context:
              platform === 'web'
                ? {
                    url: 'https://shop.example.com/checkout?step=2',
                    userAgent: 'Mozilla/5.0 (Demo)',
                  }
                : { osVersion: '15' },
            tags: { feature: 'checkout', region: 'eu-west' },
          },
        },
        // Squares repeat unevenly, so that some people meet an error more often than others.
        person: `person-${sequence ** 2 % 97}`,
        contentHash: null,
        repeatWindowMs: 0,
        maxEventsPerDay: 100_000,
      });
    }
  }
}

const AT_ONCE = 50;
for (let i = 0; i < inputs.length; i += AT_ONCE) {
  await Promise.all(inputs.slice(i, i + AT_ONCE).map((input) => storage.recordEvent(input)));
}

// An owner to log in as. Running the demo again gives the same person a new link.
const known = await storage.findUserByEmail(EMAIL);
const { token } = known
  ? await renewInvitation(storage, known)
  : await inviteUser(storage, { email: EMAIL, isOwner: true });
await dispose();
console.log(`Recorded ${sequence} events. Start the Worker with "pnpm dev", then open:`);
console.log(`http://localhost:8787/#/invite/${token}`);
