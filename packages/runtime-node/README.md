<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-runtime-node</h1>

<p><strong>Run Bugtrail on your own server, or inside your Node.js app.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-runtime-node"><img src="https://img.shields.io/npm/v/bugtrail-runtime-node?color=2c5bf2" alt="Version on npm"></a>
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

**As a server of its own.** The easiest way is a small project, for Docker or for Node.js alone:

```sh
npx create-bugtrail my-errors --on docker
npx create-bugtrail my-errors --on node
```

This package has the command `bugtrail-server`, which reads its settings from environment variables.
[The guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md) explains all of them, and Kubernetes.

**Inside an app**, on a path of its own:

```ts
import { createBugtrail } from 'bugtrail-core';
import { loadInterface, toNodeHandler } from 'bugtrail-runtime-node';

const basePath = '/bugtrail';
const bugtrail = createBugtrail({ storage, basePath });
app.use(basePath, toNodeHandler(bugtrail, { ui: loadInterface({ basePath }) }));

// Deletes old errors. Without this, nothing is ever deleted.
setInterval(() => bugtrail.runMaintenance().catch(console.error), 3_600_000);
```

It fits Express, Fastify, Koa and the `http` module of Node.js.

| Option of `toNodeHandler` | What it does                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `publicUrl`               | The address people open. Set it when a proxy is in front, or logins can fail        |
| `trustedProxies`          | How many proxies of yours are in front, to know the address of a sender. Default: 0 |
| `storeBeforeAnswer`       | Answers only once errors are stored, for places where nothing runs after a response |
| `ui`                      | The dashboard, from `loadInterface()`. It needs the package `bugtrail-ui`           |

Also here: `serve(config, options)` runs the whole server from code, and `connectMail` lets
[email alerts](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/alerts.md) reach a mail server:
`createBugtrail({ storage, alerts: { connect: connectMail, encryptionSecret } })`.
