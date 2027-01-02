# bugtrail-core

## 0.7.0

No changes in this release.

## 0.6.0

### Minor Changes

- a29e812: Take errors from OpenTelemetry, at `/otlp/v1/logs` and `/otlp/v1/traces`. Programs in Go, Rust, Java, Python, .NET, Ruby, PHP
  and others can report without a package of ours. Stack traces of these languages are read, and frames of their libraries
  are told apart from your own. New platforms: `python`, `dotnet`, `php`, `ruby` and `other`.

## 0.5.0

### Minor Changes

- 877073b: New package `bugtrail-queue-postgres`: a queue in the same Postgres database, for servers. With Postgres, a migration adds
  its table: run `bugtrail deploy` or `bugtrail migrate`. `bugtrail-core` has `consumeQueue`, which other queues can build on.

### Patch Changes

- With a queue, events are no longer accepted and then lost when the queue and the database are both away: the answer is then
  503, so the SDK sends them again, and counts those it has to give up on. `/healthz` answers 503 instead of 500 when it cannot reach the database.

## 0.4.0

### Minor Changes

- 8d2c36a: A project can keep its errors in a database of its own, of any kind: `bugtrail database add shop --database postgres`, then
  `bugtrail project create "Shop" --in shop`, or choose it in the dashboard. Each database has its own space, and one that
  is down does not affect the projects in the others. Run `bugtrail deploy` to apply the new migration. Storage adapters need
  the new `removeProjectKeys`, and keep the `database` of a project.

### Patch Changes

- ac613a8: With source maps, every component that led to a React error has its real name. Class components, and components that use
  no props and no hooks, kept the short name from the build or were left out. Update Bugtrail, then upload the source
  maps of your next release with the new version.

## 0.3.0

### Minor Changes

- 91ca9ff: Issues show how many users they affected, by user ID or else by install ID. Counting starts with this version. Storage
  adapters need a new `forgetPerson`, and get the `person` of each event. Run `bugtrail deploy` to apply the new migration.
- fd6f2fa: Alerts for new errors and for resolved ones that come back: to Slack and tools that take its format, Discord, Microsoft
  Teams, ntfy, any other tool with a signed webhook, and email through your own mail service. Addresses and passwords are
  stored encrypted, with a key that `bugtrail deploy` creates as the secret `BUGTRAIL_SECRET`. The new command
  `bugtrail secret` creates it by itself. Storage adapters need the new alert methods, and `recordEvent` returns `isNew`.
- 144676f: With source maps, the components that led to a React error have their real names instead of the short ones from the
  build. The SDK sends where each component is, so update Bugtrail before the SDK: an older one shows the places too.
- 443a9ad: Every SDK, Android included, counts the errors it had to give up on and tells the server with the next one that arrives.
  The health page shows them by project and platform. Storage adapters need the new `addLost` and `listLost`. Run
  `bugtrail deploy` to apply the new migration.
- 70e6ba8: A key can stop working by itself: choose when under Settings > Keys, or pass `--expires <days>` to
  `bugtrail key create`. The list points out keys that end within two weeks.
- 0fd3e33: Each project chooses what it keeps about people: user IDs, which are on, and IP addresses, which are off. Settings >
  Privacy says what that means under privacy laws. Run `bugtrail deploy` to apply the new migration.

### Patch Changes

- 877fa9f: Translating Android crashes with a large R8 mapping takes far less processing time, so Cloudflare's
  free plan no longer stops the work and loses events. Upload your mapping again to benefit.

## 0.2.0

From this version on, the licence is Apache 2.0. Version 0.1.0 stays under the MIT licence.

### Minor Changes

- 9adf046: An ingest key can be limited to Android package names, on the Settings page or with
  `--android-app`. Run `bugtrail deploy` to apply the new migration.
- 7fcd8fe: Admins can find one person's events by user ID, install ID or text, see how many match, and delete
  them, under Settings > Delete data. The web SDK now keeps a random install ID in the browser and
  sends it with each event; `getInstallId()` reads it, and `installId: false` turns it off. Storage
  adapters have two new methods, `countEvents` and `deleteEvents`.
- 5ef9fd0: Coding agents can read errors and change the status of issues over MCP, at your Bugtrail's address
  plus `/mcp`, or through `npx bugtrail-mcp`. They sign in with a new kind of key, the agent key. Run
  `bugtrail deploy` to apply the new migration. Storage adapters have one new method, `addKeyProject`.
- e26bfa9: A project can have its own daily event limit, days to keep events and sampling rate, and can be
  deleted with all its data. Both are on its Settings page. Run `bugtrail deploy` to apply the new
  migration. Storage adapters have new methods: `getProjectLimits`, `setProjectLimits`,
  `listProjectLimits`, `addSampled` and `deleteProject`.
- 4f81b3c: Readable stack traces for Android apps built with R8: upload `mapping.txt` with
  `bugtrail mappings upload`, and new crashes show your own classes, methods and lines.
- 33f4317: Choose what happens when the database is nearly full: set `limits.whenFull` to `delete-oldest` or
  `refuse`. `create-bugtrail` asks for your Cloudflare plan and for this choice. An existing install
  changes nothing until you set it.

### Patch Changes

- 2517d35: The health page shows the size of the database and warns when it is 80% full. Set `limits.maxDatabaseBytes` on Cloudflare's paid plan; the default is the free plan's 500 MB.
- 6db0cbc: Setup from one prompt: the page for a new project shows a prompt for your coding agent.
  `bugtrail init` adds Bugtrail to an existing Cloudflare Worker, and `bugtrail mcp add` writes the
  MCP settings for Claude Code, Codex or Antigravity.

## 0.1.0

### Minor Changes

- a01bef6: First release. Web apps send their errors to a Worker on your own Cloudflare account. It removes sensitive data, groups the errors into issues and stores them in D1. A web interface shows them with charts, search, statuses and accounts for your team.
