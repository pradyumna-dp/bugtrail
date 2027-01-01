// Bugtrail on Azure Functions. See docs/serverless.md.
import { app } from '@azure/functions';
import { createBugtrail } from 'bugtrail-core';
import { toAzureHandler } from 'bugtrail-runtime-azure';
import { connectMail, loadInterface } from 'bugtrail-runtime-node';
import { postgresPool } from 'bugtrail-runtime-node/postgres';
import { postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';

const { BUGTRAIL_DATABASE_URL, BUGTRAIL_SECRET } = process.env;

const bugtrail = createBugtrail({
  storage: postgresStorage(postgresDatabase(postgresPool(BUGTRAIL_DATABASE_URL, { max: 5 }))),
  limits: { maxDatabaseBytes: 1_000_000_000, whenFull: 'delete-oldest' },
  alerts: { connect: connectMail, encryptionSecret: BUGTRAIL_SECRET },
});

app.http('bugtrail', {
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  // Bugtrail checks every key and login itself.
  authLevel: 'anonymous',
  route: '{*path}',
  handler: toAzureHandler(bugtrail, { ui: loadInterface() }),
});

// Deletes old errors, every hour. Without this, nothing is ever deleted.
app.timer('cleanup', {
  schedule: '0 17 * * * *',
  handler: async (_timer, context) => {
    context.log('deleted expired data', await bugtrail.runMaintenance());
  },
});
