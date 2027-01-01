// Bugtrail on Google Cloud Functions. See docs/serverless.md.
import { http } from '@google-cloud/functions-framework';
import { createBugtrail } from 'bugtrail-core';
import { connectMail, loadInterface, toNodeHandler } from 'bugtrail-runtime-node';
import { postgresPool } from 'bugtrail-runtime-node/postgres';
import { postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';

const { BUGTRAIL_DATABASE_URL, BUGTRAIL_SECRET } = process.env;

const bugtrail = createBugtrail({
  storage: postgresStorage(postgresDatabase(postgresPool(BUGTRAIL_DATABASE_URL, { max: 5 }))),
  limits: { maxDatabaseBytes: 1_000_000_000, whenFull: 'delete-oldest' },
  alerts: { connect: connectMail, encryptionSecret: BUGTRAIL_SECRET },
});

http(
  'bugtrail',
  toNodeHandler(bugtrail, {
    ui: loadInterface(),
    // Google stops the processor after the answer, so errors are stored before it.
    storeBeforeAnswer: true,
    trustedProxies: 1,
  }),
);

// Deletes old errors. Deploy it as a function of its own, which only Cloud Scheduler may call.
http('cleanup', async (_request, response) => {
  response.json(await bugtrail.runMaintenance());
});
