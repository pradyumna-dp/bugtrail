# bugtrail-cli

## 0.1.1

### Patch Changes

- f4f7b3c: With `--remote --json`, commands now print only JSON. A status line from wrangler came before it.
- Updated dependencies [76bc3eb]
  - bugtrail-core@0.1.1
  - bugtrail-storage-d1@0.1.1

## 0.1.0

### Minor Changes

- a01bef6: First release. Web apps send their errors to a Worker on your own Cloudflare account. It removes sensitive data, groups the errors into issues and stores them in D1. A web interface shows them with charts, search, statuses and accounts for your team.

### Patch Changes

- Updated dependencies [a01bef6]
  - bugtrail-core@0.1.0
  - bugtrail-storage-d1@0.1.0
