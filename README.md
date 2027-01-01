<div align="center">

<img src="packages/ui/public/favicon.svg" width="72" alt="">

# Bugtrail

**Open-source error tracking that runs in your own cloud, without a server to look after.**

[![npm](docs/images/badge-npm.svg)](https://www.npmjs.com/package/create-bugtrail)
[![CI](https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml)
[![Licence: Apache 2.0](docs/images/badge-licence.svg)](LICENSE)

[Documentation](https://pradyumna-dp.github.io/bugtrail/) · [Get started](#get-started) · [Connect your app](#connect-your-app) · [How it works](#how-it-works) · [Coming soon](#coming-soon)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/issues-dark.png">
  <img src="docs/images/issues-light.png" alt="The issues page of Bugtrail: a chart of events over time above a list of grouped errors, each with its count and status">
</picture>

Bugtrail collects errors from your websites, servers and apps, groups them into issues, and shows you what broke,
where and how often. You run it on your own Cloudflare account or your own server, so your errors stay with you.

> [!NOTE]
> **Bugtrail is an early test version.** It works, but expect changes between versions. Please
> [report what goes wrong](https://github.com/pradyumna-dp/bugtrail/issues).

## What you get

- **Issues, not logs.** A thousand copies of the same error become one issue, with its count, releases, environments and
  when it was first and last seen.
- **Errors from every side.** Web, React, Node.js, Cloudflare Workers, Android, and [Go, Rust and more](docs/opentelemetry.md) report to the
  same place.
- **Stack traces you can read.** Your own code stands out from libraries. Upload
  [source maps](docs/source-maps.md) to see your real files and lines for minified code, or the
  [R8 mapping](jvm/bugtrail-android#readable-stack-traces-with-r8) for Android; both are optional.
- **Help from your coding agent.** It can set Bugtrail up from one prompt, read your errors over
  [MCP](packages/mcp) and mark what it is working on.
- **Alerts where you are.** New errors, and resolved ones that come back, reach Slack, Discord, Teams, ntfy, a webhook of
  your own, or [email through your mail service](docs/alerts.md).
- **A way to work through them.** See how many users each error affected. Mark issues as resolved or ignored, or add statuses of your own. A resolved issue that
  happens again comes back by itself.
- **Room for a team.** Separate projects, with admins, members and viewers for each.
- **Privacy by default.** Emails, passwords, tokens and card-like numbers are removed before anything is stored, and
  one person's errors can be found and deleted when they ask. You choose whether to keep
  [user IDs and IP addresses](docs/privacy.md).
- **Limits by default.** Rate limits, a daily quota for each project and automatic deletion of old data keep a flood of
  errors in check. You choose what happens when the [database is nearly full](docs/capacity.md).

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
your first project. Bugtrail then shows you the code for your app, and a prompt that has your coding agent do it.

Would you rather use your own server? `npx create-bugtrail my-errors --on docker` makes a project for Docker, with its own database.
[The guide](docs/server.md) also covers Kubernetes and Node.js alone.

The [documentation](https://pradyumna-dp.github.io/bugtrail/) goes through each step, and shows how to add Bugtrail to a
Cloudflare Worker you already have.

## Connect your app

Create an **ingest key** in your project's settings and add the SDK for your platform. An ingest key can only send errors,
so it is safe inside a website or an app.

| Platform           | Package                                                                                                              | Guide                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Web                | [`bugtrail-sdk-web`](https://www.npmjs.com/package/bugtrail-sdk-web) on npm                                          | [Web guide](packages/sdk-web)                         |
| React 18 and 19    | [`bugtrail-sdk-react`](https://www.npmjs.com/package/bugtrail-sdk-react) on npm                                      | [React guide](packages/sdk-react)                     |
| Node.js            | [`bugtrail-sdk-node`](https://www.npmjs.com/package/bugtrail-sdk-node) on npm                                        | [Node.js guide](packages/sdk-node)                    |
| Cloudflare Workers | [`bugtrail-sdk-workers`](https://www.npmjs.com/package/bugtrail-sdk-workers) on npm                                  | [Workers guide](packages/sdk-workers)                 |
| Spring Boot        | `bugtrail-spring-boot-starter` on Maven Central                                                                      | [Spring Boot guide](jvm/bugtrail-spring-boot-starter) |
| Go, Rust and more  | [OpenTelemetry](https://opentelemetry.io)                                                                            | [OpenTelemetry guide](docs/opentelemetry.md)          |
| Android 6 and up   | [`bugtrail-android`](https://central.sonatype.com/artifact/io.github.pradyumna-dp/bugtrail-android) on Maven Central | [Android guide](jvm/bugtrail-android)                 |

### On a website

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

### In an Android app

Add the SDK to your app's `build.gradle.kts`:

```kotlin
implementation("io.github.pradyumna-dp:bugtrail-android:0.7.0")
```

Then start it in your `Application` class, and name that class in the manifest (`android:name=".ShopApp"`):

```kotlin
import android.app.Application
import io.github.pradyumnadp.bugtrail.BugtrailOptions
import io.github.pradyumnadp.bugtrail.android.Bugtrail

class ShopApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Bugtrail.init(
            this,
            BugtrailOptions("https://my-errors.example.workers.dev", "bt_ingest_…").setEnvironment("production"),
        )
    }
}
```

Use an ingest key without web addresses. A crash is saved on the device and sent when the app next starts.

### In any other language

Go, Rust, Java, Python, .NET, Ruby and PHP programs report through [OpenTelemetry](docs/opentelemetry.md), without a package of ours.

The guides in the table explain the rest, such as React error boundaries, Express and Workers handlers.

## How it works

**Your errors. Your cloud. Your choice.** Bugtrail is a small library, not a service you sign up for. Add it to a project
you already have, or run it on its own, and point every app you own at it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.svg">
  <img src="docs/images/overview-light.svg" alt="Web, React, Node.js, Workers, Android, Spring Boot, Go and Rust apps send errors to Bugtrail, with iOS coming. Bugtrail checks keys and limits, removes private data, groups errors into issues and notices when a bug returns. You see the result in a dashboard, on the command line, through an API with a coding agent, or as an alert. It runs on Cloudflare Workers, on the functions of AWS, Google and Azure, with Docker, on Kubernetes and on your own servers. Cloudflare D1, Postgres, MySQL or SQLite is its database; ClickHouse is coming.">
</picture>

- **Run it anywhere.** The core uses only web standards, so it is not tied to one cloud. Serverless, a container or a
  machine under your desk: you decide.
- **Bring your own database.** Storage is a small adapter. Swap it, and everything else stays the same.
- **Connect everything.** Website, backend and mobile app report to one place, so you see the whole story.
- **Keep what is yours.** Every error stays in your own infrastructure. Nothing is sent to the makers of Bugtrail.

> [!IMPORTANT]
> **Today it runs on Cloudflare Workers, and [on your own servers](docs/server.md) with Docker, Kubernetes or Node.js.** So do
> [AWS Lambda, Google Cloud Functions and Azure Functions](docs/serverless.md). It stores errors in D1, Postgres, MySQL, SQLite or Turso.

## Coming soon

The goal: any platform, any cloud, any database. The order may change, and there are no dates yet.

**More platforms to report from**

- iOS SDK

**Later**

- Single sign-on
- Following one failure across web, mobile and server
- Assigning and merging issues, with links to GitHub and Jira
- ClickHouse storage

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

| Package                                                 | What it does                                   |
| ------------------------------------------------------- | ---------------------------------------------- |
| [create-bugtrail](packages/create-bugtrail)             | Creates a project to deploy                    |
| [bugtrail-cli](packages/cli)                            | Deploys Bugtrail and manages projects and keys |
| [bugtrail-ui](packages/ui)                              | The dashboard                                  |
| [bugtrail-mcp](packages/mcp)                            | Connects local coding agents to Bugtrail       |
| [bugtrail-core](packages/core)                          | Ingest, scrubbing, grouping and the read API   |
| [bugtrail-storage-d1](packages/storage-d1)              | Stores data in Cloudflare D1                   |
| [bugtrail-storage-sqlite](packages/storage-sqlite)      | Stores data in a SQLite file, or on Turso      |
| [bugtrail-storage-postgres](packages/storage-postgres)  | Stores data in Postgres                        |
| [bugtrail-storage-mysql](packages/storage-mysql)        | Stores data in MySQL                           |
| [bugtrail-runtime-workers](packages/runtime-workers)    | Runs the core on Cloudflare Workers            |
| [bugtrail-runtime-node](packages/runtime-node)          | Runs the core on a server, or in a Node.js app |
| [bugtrail-queue-cloudflare](packages/queue-cloudflare)  | Queues events with Cloudflare Queues           |
| [bugtrail-queue-postgres](packages/queue-postgres)      | Queues events in Postgres                      |
| [bugtrail-queue-sqs](packages/queue-sqs)                | Queues events with Amazon SQS                  |
| [bugtrail-queue-redis](packages/queue-redis)            | Queues events with Redis or Valkey             |
| [bugtrail-runtime-lambda](packages/runtime-lambda)      | Runs the core on AWS Lambda                    |
| [bugtrail-runtime-azure](packages/runtime-azure)        | Runs the core on Azure Functions               |
| [bugtrail-sdk-web](packages/sdk-web)                    | Reports errors from web pages                  |
| [bugtrail-sdk-react](packages/sdk-react)                | Reports errors from React apps                 |
| [bugtrail-sdk-node](packages/sdk-node)                  | Reports errors from Node.js                    |
| [bugtrail-sdk-workers](packages/sdk-workers)            | Reports errors from Cloudflare Workers         |
| [bugtrail-sdk-core](packages/sdk-core)                  | What the JavaScript SDKs share                 |
| [bugtrail-android](jvm/bugtrail-android)                | Reports crashes from Android apps              |
| [Spring Boot starter](jvm/bugtrail-spring-boot-starter) | Reports errors from Spring Boot apps           |
| [bugtrail-testkit](packages/testkit)                    | Contract tests for storage and queue adapters  |

The event format is described in [spec](spec).

</details>

## Contributing

Bug reports, ideas and pull requests are welcome; [CONTRIBUTING.md](CONTRIBUTING.md) explains how. Please report security
problems [privately](SECURITY.md).

[Releasing](docs/releasing.md) explains how versions go out.

## Licence

[Apache 2.0](LICENSE). Version 0.1.0 was published under the MIT licence.
