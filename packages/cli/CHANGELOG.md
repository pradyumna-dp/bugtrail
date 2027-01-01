# bugtrail-cli

## 0.7.0

### Patch Changes

- Updated dependencies
- Updated dependencies
  - bugtrail-runtime-node@0.7.0
  - bugtrail-core@0.7.0
  - bugtrail-storage-d1@0.7.0
  - bugtrail-storage-sqlite@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [a29e812]
  - bugtrail-core@0.6.0
  - bugtrail-runtime-node@0.6.0
  - bugtrail-storage-d1@0.6.0
  - bugtrail-storage-sqlite@0.6.0

## 0.5.0

### Minor Changes

- 877073b: Run Bugtrail on your own server: `create-bugtrail --on docker` makes a project with its own Postgres, and `--on node` one
  for Node.js alone. New package `bugtrail-runtime-node`, which also puts Bugtrail on a path of an Express, Fastify or other Node.js
  app. There are a Docker image and files for Kubernetes. The `bugtrail` commands work there without wrangler.

### Patch Changes

- Updated dependencies [877073b]
- Updated dependencies [877073b]
  - bugtrail-runtime-node@0.5.0
  - bugtrail-core@0.5.0
  - bugtrail-storage-d1@0.5.0
  - bugtrail-storage-sqlite@0.5.0

## 0.4.0

### Minor Changes

- b0c1156: `create-bugtrail` asks where to store errors: Cloudflare D1, Postgres, MySQL or Turso. `bugtrail deploy` connects the Worker
  to that database, and every command works with it. `bugtrail init --database postgres` does the same for a Worker you
  already have. Nothing changes for an existing install.
- 8d2c36a: A project can keep its errors in a database of its own, of any kind: `bugtrail database add shop --database postgres`, then
  `bugtrail project create "Shop" --in shop`, or choose it in the dashboard. Each database has its own space, and one that
  is down does not affect the projects in the others. Run `bugtrail deploy` to apply the new migration. Storage adapters need
  the new `removeProjectKeys`, and keep the `database` of a project.

### Patch Changes

- ac613a8: With source maps, every component that led to a React error has its real name. Class components, and components that use
  no props and no hooks, kept the short name from the build or were left out. Update Bugtrail, then upload the source
  maps of your next release with the new version.
- ac613a8: `--json` prints only JSON for the local database too. Before, a line about `.dev.vars` came first.
- ad036c9: Source maps from the newest Vite give the right lines and function names where the build moved a function into its
  caller. Before, such a line could point at the end of the function instead.
- Updated dependencies [ac613a8]
- Updated dependencies [8d2c36a]
- Updated dependencies [5c96519]
  - bugtrail-core@0.4.0
  - bugtrail-storage-d1@0.4.0
  - bugtrail-storage-sqlite@0.4.0

## 0.3.0

### Minor Changes

- fd6f2fa: Alerts for new errors and for resolved ones that come back: to Slack and tools that take its format, Discord, Microsoft
  Teams, ntfy, any other tool with a signed webhook, and email through your own mail service. Addresses and passwords are
  stored encrypted, with a key that `bugtrail deploy` creates as the secret `BUGTRAIL_SECRET`. The new command
  `bugtrail secret` creates it by itself. Storage adapters need the new alert methods, and `recordEvent` returns `isNew`.
- 70e6ba8: A key can stop working by itself: choose when under Settings > Keys, or pass `--expires <days>` to
  `bugtrail key create`. The list points out keys that end within two weeks.

### Patch Changes

- 877fa9f: Translating Android crashes with a large R8 mapping takes far less processing time, so Cloudflare's
  free plan no longer stops the work and loses events. Upload your mapping again to benefit.
- Updated dependencies [91ca9ff]
- Updated dependencies [fd6f2fa]
- Updated dependencies [144676f]
- Updated dependencies [443a9ad]
- Updated dependencies [70e6ba8]
- Updated dependencies [0fd3e33]
- Updated dependencies [877fa9f]
  - bugtrail-core@0.3.0
  - bugtrail-storage-d1@0.3.0

## 0.2.0

From this version on, the licence is Apache 2.0. Version 0.1.0 stays under the MIT licence.

### Minor Changes

- 9adf046: An ingest key can be limited to Android package names, on the Settings page or with
  `--android-app`. Run `bugtrail deploy` to apply the new migration.
- 5ef9fd0: Coding agents can read errors and change the status of issues over MCP, at your Bugtrail's address
  plus `/mcp`, or through `npx bugtrail-mcp`. They sign in with a new kind of key, the agent key. Run
  `bugtrail deploy` to apply the new migration. Storage adapters have one new method, `addKeyProject`.
- 6db0cbc: Setup from one prompt: the page for a new project shows a prompt for your coding agent.
  `bugtrail init` adds Bugtrail to an existing Cloudflare Worker, and `bugtrail mcp add` writes the
  MCP settings for Claude Code, Codex or Antigravity.
- 4f81b3c: Readable stack traces for Android apps built with R8: upload `mapping.txt` with
  `bugtrail mappings upload`, and new crashes show your own classes, methods and lines.

### Patch Changes

- 2517d35: With `--remote --json`, commands now print only JSON. A status line from wrangler came before it.
- Updated dependencies [9adf046]
- Updated dependencies [2517d35]
- Updated dependencies [7fcd8fe]
- Updated dependencies [5ef9fd0]
- Updated dependencies [6db0cbc]
- Updated dependencies [e26bfa9]
- Updated dependencies [4f81b3c]
- Updated dependencies [33f4317]
  - bugtrail-core@0.2.0
  - bugtrail-storage-d1@0.2.0

## 0.1.0

### Minor Changes

- a01bef6: First release. Web apps send their errors to a Worker on your own Cloudflare account. It removes sensitive data, groups the errors into issues and stores them in D1. A web interface shows them with charts, search, statuses and accounts for your team.

### Patch Changes

- Updated dependencies [a01bef6]
  - bugtrail-core@0.1.0
  - bugtrail-storage-d1@0.1.0
