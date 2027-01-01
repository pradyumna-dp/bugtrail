// Bugtrail on AWS Lambda. See docs/serverless.md.
import { SQS } from '@aws-sdk/client-sqs';
import { createBugtrail } from 'bugtrail-core';
import { sqsQueue } from 'bugtrail-queue-sqs';
import { toLambdaHandler } from 'bugtrail-runtime-lambda';
import { connectMail, loadInterface } from 'bugtrail-runtime-node';
import { postgresPool } from 'bugtrail-runtime-node/postgres';
import { postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';

const { BUGTRAIL_DATABASE_URL, BUGTRAIL_SECRET, QUEUE_URL } = process.env;

const bugtrail = createBugtrail({
  // Each copy of the function handles one request at a time, so it needs few connections.
  storage: postgresStorage(postgresDatabase(postgresPool(BUGTRAIL_DATABASE_URL, { max: 2 }))),
  queue: sqsQueue(new SQS({}), QUEUE_URL),
  limits: { maxDatabaseBytes: 1_000_000_000, whenFull: 'delete-oldest' },
  alerts: { connect: connectMail, encryptionSecret: BUGTRAIL_SECRET },
});

export const handler = toLambdaHandler(bugtrail, { ui: loadInterface() });
