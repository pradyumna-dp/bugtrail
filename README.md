# Bugtrail

Open-source error tracking for serverless. Your errors stay in your own cloud.

> **Early development.** Bugtrail runs on Cloudflare Workers and D1. It collects errors from web, React, Node,
> Workers and Android apps, groups them into issues and shows them in a web interface with statuses, charts
> and accounts. Other platforms are still to come.

## Get started

You need Node 22.19 or newer and a Cloudflare account; the free plan is enough.

```sh
npx create-bugtrail my-errors
cd my-errors
npm install
npx wrangler login
npx bugtrail deploy
npx bugtrail user invite you@example.com --owner --remote
```

The last command prints a link. Open it, choose a password and create your first project. The page then shows
the code to add to your app.

## Try it from this repository

You need Node 22.19 or newer and pnpm.

```sh
pnpm install
pnpm build
pnpm --dir examples/workers seed   # creates a local database, a project and its keys
pnpm --dir examples/workers dev    # Bugtrail on http://localhost:8787
pnpm --dir examples/web dev        # in a second terminal: http://localhost:5173
```

To look at the web interface with two weeks of made-up errors, run `pnpm --dir examples/workers demo` before
starting the Worker, and open the link it prints.

Press the buttons on the page, then list the grouped issues:

```sh
pnpm --dir examples/workers show-issues
```

The other apps in [examples](examples) use the same database: `react`, `node`, `shop-worker` and `android`.

After pulling a change that adds a migration, run the seed command again. It upgrades the local
database, keeps its data, and creates a new project and keys.

## Readable stack traces

Bugtrail shows your own files, lines and function names for minified code once you upload source maps. That is
optional; [the guide](docs/source-maps.md) explains it.

## Packages

| Package                                                | What it does                                   |
| ------------------------------------------------------ | ---------------------------------------------- |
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
| [bugtrail-ui](packages/ui)                             | The web interface                              |
| [bugtrail-cli](packages/cli)                           | Deploys Bugtrail and manages projects and keys |
| [create-bugtrail](packages/create-bugtrail)            | Creates a project to deploy                    |
| [bugtrail-testkit](packages/testkit)                   | Contract tests for storage and queue adapters  |

The event format is described in [spec](spec).

## Develop

`pnpm check` builds, lints, type-checks and runs every test. `pnpm format` fixes formatting.

`pnpm test:template` packs every package, creates a project from them outside this repository and sends
an error through it.

Run `pnpm changeset` to describe a change that users will notice. [Releasing](docs/releasing.md) explains the
rest.

## Licence

[MIT](LICENSE)
