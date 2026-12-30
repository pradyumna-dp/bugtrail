# bugtrail-core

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
