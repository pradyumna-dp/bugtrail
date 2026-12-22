# Bugtrail

Open-source error tracking for serverless. Your errors stay in your own cloud.

> **Early development.** One path works so far, on your own machine: a browser error travels from the
> web SDK through a Cloudflare Worker into D1, is grouped into an issue, and is read back through the
> API. Rate limits, a daily quota, retention, a queue and a deployment tool are in place, but there is
> no UI yet, and the packages are not on npm yet.

## Try it locally

You need Node 22.19 or newer and pnpm.

```sh
pnpm install
pnpm build
pnpm --dir examples/workers seed   # creates a local database, a project and its keys
pnpm --dir examples/workers dev    # Bugtrail on http://localhost:8787
pnpm --dir examples/web dev        # in a second terminal: http://localhost:5173
```

Press the buttons on the page, then list the grouped issues:

```sh
pnpm --dir examples/workers show-issues
```

After pulling a change that adds a migration, run the seed command again. It upgrades the local
database, keeps its data, and creates a new project and keys.

## Packages

| Package                                                | What it does                                   |
| ------------------------------------------------------ | ---------------------------------------------- |
| [bugtrail-core](packages/core)                         | Ingest, scrubbing, grouping and the read API   |
| [bugtrail-storage-d1](packages/storage-d1)             | Stores data in Cloudflare D1                   |
| [bugtrail-runtime-workers](packages/runtime-workers)   | Runs the core on Cloudflare Workers            |
| [bugtrail-queue-cloudflare](packages/queue-cloudflare) | Queues events with Cloudflare Queues           |
| [bugtrail-sdk-web](packages/sdk-web)                   | Reports errors from web pages                  |
| [bugtrail-cli](packages/cli)                           | Deploys Bugtrail and manages projects and keys |
| [create-bugtrail](packages/create-bugtrail)            | Creates a project to deploy                    |
| [bugtrail-testkit](packages/testkit)                   | Contract tests for storage and queue adapters  |

The event format is described in [spec](spec).

## Develop

`pnpm check` builds, lints, type-checks and runs every test. `pnpm format` fixes formatting.

`pnpm test:template` packs every package, creates a project from them outside this repository and sends
an error through it.

Run `pnpm changeset` to describe a change that users will notice. All packages share one version. To
release, run `pnpm changeset version`, commit, then `pnpm build` and `pnpm changeset publish`.

## Licence

[MIT](LICENSE)
