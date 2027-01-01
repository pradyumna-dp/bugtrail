<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-queue-sqs</h1>

<p><strong>Queue errors with Amazon SQS.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-queue-sqs"><img src="https://img.shields.io/npm/v/bugtrail-queue-sqs?color=2c5bf2" alt="Version on npm"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml"><img src="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-green" alt="Licence: Apache 2.0"></a>
</p>

<p>
<a href="https://github.com/pradyumna-dp/bugtrail#readme">What is Bugtrail?</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#get-started">Get started</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#packages">All packages</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail/issues">Report a problem</a>
</p>

</div>

> Part of [Bugtrail](https://github.com/pradyumna-dp/bugtrail), open-source error tracking that runs in your own cloud. Your errors stay with you.

```sh
npm install bugtrail-queue-sqs @aws-sdk/client-sqs
```

Errors wait in a standard SQS queue until they are stored, so a database that is down for a while loses none.

```ts
import { SQS } from '@aws-sdk/client-sqs';
import { createBugtrail } from 'bugtrail-core';
import { sqsQueue } from 'bugtrail-queue-sqs';

const queue = sqsQueue(new SQS({}), process.env.QUEUE_URL);
const bugtrail = createBugtrail({ storage, queue });
```

**On Lambda**, let the queue call the function; `toLambdaHandler` of
[bugtrail-runtime-lambda](https://www.npmjs.com/package/bugtrail-runtime-lambda) stores what it brings. Turn on
`ReportBatchItemFailures`. [The guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/serverless.md) has a template with all of it.

**On a server**, take them out yourself:

```ts
const consumer = queue.consume((job) => bugtrail.processJob(job));
// Before the process ends:
await consumer.stop();
```

- It needs the rights `sqs:SendMessage`, and on a server also `sqs:ReceiveMessage`, `sqs:DeleteMessage` and
  `sqs:ChangeMessageVisibility`.
- Give the queue a dead-letter queue. On a server, 30 tries take about a day.
- [The Bugtrail server](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md) uses it with `BUGTRAIL_QUEUE=https://sqs.…`, when both packages are
  installed.
