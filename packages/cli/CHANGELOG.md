# bugtrail-cli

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
