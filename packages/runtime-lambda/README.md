<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-runtime-lambda</h1>

<p><strong>Run Bugtrail on AWS Lambda.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-runtime-lambda"><img src="https://img.shields.io/npm/v/bugtrail-runtime-lambda?color=2c5bf2" alt="Version on npm"></a>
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
npm install bugtrail-runtime-lambda bugtrail-core
```

```ts
import { createBugtrail } from 'bugtrail-core';
import { toLambdaHandler } from 'bugtrail-runtime-lambda';
import { loadInterface } from 'bugtrail-runtime-node';

export const handler = toLambdaHandler(createBugtrail({ storage, queue }), { ui: loadInterface() });
```

One function does everything, depending on what calls it:

| Called by                                             | It                                                                    |
| ----------------------------------------------------- | --------------------------------------------------------------------- |
| A function URL, API Gateway (HTTP or REST), or an ALB | Takes errors in, and serves the API and the dashboard                 |
| An SQS queue                                          | Stores the errors, and names those that failed so that they come back |
| A schedule of EventBridge                             | Deletes old errors                                                    |

[The guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/serverless.md) has a template that creates all of it. Behind another domain, pass
`publicUrl: 'https://errors.example.com'`, or logins can fail.
