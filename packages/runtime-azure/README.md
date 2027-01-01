<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-runtime-azure</h1>

<p><strong>Run Bugtrail on Azure Functions.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-runtime-azure"><img src="https://img.shields.io/npm/v/bugtrail-runtime-azure?color=2c5bf2" alt="Version on npm"></a>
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
npm install bugtrail-runtime-azure bugtrail-core @azure/functions
```

```ts
import { app } from '@azure/functions';
import { createBugtrail } from 'bugtrail-core';
import { toAzureHandler } from 'bugtrail-runtime-azure';
import { loadInterface } from 'bugtrail-runtime-node';

const bugtrail = createBugtrail({ storage });

app.http('bugtrail', {
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  authLevel: 'anonymous', // Bugtrail checks every key and login itself
  route: '{*path}',
  handler: toAzureHandler(bugtrail, { ui: loadInterface() }),
});

// Deletes old errors. Without this, nothing is ever deleted.
app.timer('cleanup', { schedule: '0 17 * * * *', handler: () => bugtrail.runMaintenance() });
```

It is for version 4 of the Node.js programming model. Set `"routePrefix": ""` in `host.json`.
[The guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/serverless.md) has all the files. Behind another domain, pass
`publicUrl: 'https://errors.example.com'`, or logins can fail.
