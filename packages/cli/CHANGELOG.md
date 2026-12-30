# bugtrail-cli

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
