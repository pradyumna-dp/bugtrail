<div align="center">

<img src="packages/ui/public/favicon.svg" width="72" alt="">

# Bugtrail

**Open-source error tracking that runs in your own cloud, without a server to look after.**

[![npm](https://img.shields.io/npm/v/create-bugtrail?label=npm&color=2c5bf2)](https://www.npmjs.com/package/create-bugtrail)
[![CI](https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2c5bf2)](LICENSE)

[Get started](#get-started) · [Connect your app](#connect-your-app) · [How it works](#how-it-works) · [Coming soon](#coming-soon)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/issues-dark.png">
  <img src="docs/images/issues-light.png" alt="The issues page of Bugtrail: a chart of events over time above a list of grouped errors, each with its count and status">
</picture>

Bugtrail collects errors from your websites, servers and apps, groups them into issues, and shows you what broke,
where and how often. You run it on your own Cloudflare account, so your errors stay with you.

> [!NOTE]
> **Bugtrail is an early test version.** It works, but expect changes between versions. Please
> [report what goes wrong](https://github.com/pradyumna-dp/bugtrail/issues).

## What you get

- **Issues, not logs.** A thousand copies of the same error become one issue, with its count, releases, environments and
  when it was first and last seen.
- **Errors from every side.** Web, React, Node.js, Cloudflare Workers and Android report to the same place.
- **Stack traces you can read.** Your own code stands out from libraries. Upload
  [source maps](docs/source-maps.md) to see your real files and lines for minified code; this is optional.
- **A way to work through them.** Mark issues as resolved or ignored, or add statuses of your own. A resolved issue that
  happens again comes back by itself.
- **Room for a team.** Separate projects, with admins, members and viewers for each.
- **Privacy by default.** Emails, passwords, tokens and card-like numbers are removed before anything is stored.
- **Limits by default.** Rate limits, a daily quota and automatic deletion of old data keep a bad day from filling your
  database.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/issue-dark.png">
  <img src="docs/images/issue-light.png" alt="One issue in Bugtrail: its message, counts, a chart of the last 14 days, releases, environments and the stack trace">
</picture>

## Get started

You need Node 22.19 or newer and a Cloudflare account. The free plan is enough to begin with.

```sh
npx create-bugtrail my-errors
cd my-errors
npm install
npx wrangler login
npx bugtrail deploy
npx bugtrail user invite you@example.com --owner --remote
```

`deploy` lists what it will create and asks first. The last command prints a link: open it, choose a password and create
your first project. Bugtrail then shows you the code for your app.

## Connect your app

Create an **ingest key** in your project's settings and add the SDK for your platform. An ingest key can only send errors,
so it is safe inside a website or an app.

| Platform           | Package                                        | Get it from                |
| ------------------ | ---------------------------------------------- | -------------------------- |
| Web                | [`bugtrail-sdk-web`](packages/sdk-web)         | npm                        |
| React 18 and 19    | [`bugtrail-sdk-react`](packages/sdk-react)     | npm                        |
| Node.js            | [`bugtrail-sdk-node`](packages/sdk-node)       | npm                        |
| Cloudflare Workers | [`bugtrail-sdk-workers`](packages/sdk-workers) | npm                        |
| Android 6 and up   | [`bugtrail-android`](jvm/bugtrail-android)     | Maven Central, coming soon |

For a website, that is all it takes:

```sh
npm install bugtrail-sdk-web
```

```ts
import { init } from 'bugtrail-sdk-web';

const bugtrail = init({
  url: 'https://my-errors.example.workers.dev', // your Bugtrail
  key: 'bt_ingest_…',
  release: '1.0.0',
  environment: 'production',
});
```

Uncaught errors are now reported on their own. To report one you caught yourself:

```ts
bugtrail.captureException(error, { tags: { feature: 'checkout' } });
```

Each package's page explains the rest, such as React error boundaries, Express and Workers handlers.

## How it works

```mermaid
flowchart LR
  subgraph apps [Your apps]
    direction TB
    web[Web and React]
    server[Node.js and Workers]
    android[Android]
  end
  subgraph cloud [Your Cloudflare account]
    direction LR
    ingest[Check key<br>and limits] -.->|optional queue| process[Remove private data,<br>group into issues]
    process --> db[(D1 database)]
    db --> ui[Dashboard<br>and command line]
  end
  web --> ingest
  server --> ingest
  android --> ingest
```

Everything on the right is one Cloudflare Worker and one database, which you own. There is no other server, and nothing is
sent to the makers of Bugtrail. Storage, queue and runtime are separate packages, so other platforms can follow.

## Coming soon

Bugtrail runs on Cloudflare today. This is where it is going; the order may change, and there are no dates yet.

**Next**

- Android SDK on Maven Central
- Readable stack traces for Android apps minified with R8
- An MCP server, so that coding agents can read your errors and help fix them
- Setup from one prompt to your coding agent

**More places to run it**

- Postgres storage, and a separate database for each project
- Node.js, AWS Lambda, Docker and Kubernetes
- Queues on Amazon SQS, Redis and Postgres

**More platforms to report from**

- OpenTelemetry, with guides for Go and Rust
- Spring Boot starter
- iOS SDK

**Later**

- Alerts by email, Slack and webhook
- Single sign-on
- Following one failure across web, mobile and server
- Assigning and merging issues, with links to GitHub and Jira
- SQLite and ClickHouse storage

Missing something? [Open an issue](https://github.com/pradyumna-dp/bugtrail/issues) and say what you need.

## Try it on your computer

This starts Bugtrail with two weeks of made-up errors. You need Node 22.19 or newer and [pnpm](https://pnpm.io).

```sh
git clone https://github.com/pradyumna-dp/bugtrail.git
cd bugtrail
pnpm install
pnpm build
pnpm --dir examples/workers demo   # prints a link to log in with
pnpm --dir examples/workers dev    # then open that link
```

To send errors of your own, use the apps in [examples](examples): run `pnpm --dir examples/workers seed` once for a project
and its keys, keep Bugtrail running, and start `pnpm --dir examples/web dev` in a second terminal.

## Packages

<details>
<summary>What is in this repository</summary>

| Package                                                | What it does                                   |
| ------------------------------------------------------ | ---------------------------------------------- |
| [create-bugtrail](packages/create-bugtrail)            | Creates a project to deploy                    |
| [bugtrail-cli](packages/cli)                           | Deploys Bugtrail and manages projects and keys |
| [bugtrail-ui](packages/ui)                             | The dashboard                                  |
| [bugtrail-core](packages/core)                         | Ingest, scrubbing, grouping and the read API   |
| [bugtrail-storage-d1](packages/storage-d1)             | Stores data in Cloudflare D1                   |
| [bugtrail-runtime-workers](packages/runtime-workers)   | Runs the core on Cloudflare Workers            |
| [bugtrail-queue-cloudflare](packages/queue-cloudflare) | Queues events with Cloudflare Queues           |
| [bugtrail-sdk-web](packages/sdk-web)                   | Reports errors from web pages                  |
| [bugtrail-sdk-react](packages/sdk-react)               | Reports errors from React apps                 |
| [bugtrail-sdk-node](packages/sdk-node)                 | Reports errors from Node.js                    |
| [bugtrail-sdk-workers](packages/sdk-workers)           | Reports errors from Cloudflare Workers         |
| [bugtrail-sdk-core](packages/sdk-core)                 | What the JavaScript SDKs share                 |
| [bugtrail-android](jvm/bugtrail-android)               | Reports crashes from Android apps              |
| [bugtrail-testkit](packages/testkit)                   | Contract tests for storage and queue adapters  |

The event format is described in [spec](spec).

</details>

## Contributing

Bug reports, ideas and pull requests are welcome. Before you send a change:

- `pnpm check` builds, lints, type-checks and runs every test. `pnpm format` fixes formatting.
- `pnpm test:template` creates a project from the packed packages and sends an error through it.
- `pnpm changeset` describes a change that users will notice.

The Android SDK has its own [instructions](jvm), and [Releasing](docs/releasing.md) explains how versions go out.

## Licence

[MIT](LICENSE)
