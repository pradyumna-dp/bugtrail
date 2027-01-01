# create-bugtrail

## 0.3.0

No changes in this release.

## 0.2.0

From this version on, the licence is Apache 2.0. Version 0.1.0 stays under the MIT licence.

### Minor Changes

- 33f4317: Choose what happens when the database is nearly full: set `limits.whenFull` to `delete-oldest` or
  `refuse`. `create-bugtrail` asks for your Cloudflare plan and for this choice. An existing install
  changes nothing until you set it.

### Patch Changes

- 2517d35: The health page shows the size of the database and warns when it is 80% full. Set `limits.maxDatabaseBytes` on Cloudflare's paid plan; the default is the free plan's 500 MB.

## 0.1.0

### Minor Changes

- a01bef6: First release. Web apps send their errors to a Worker on your own Cloudflare account. It removes sensitive data, groups the errors into issues and stores them in D1. A web interface shows them with charts, search, statuses and accounts for your team.
