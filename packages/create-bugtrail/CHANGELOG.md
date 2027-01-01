# create-bugtrail

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

### Minor Changes

- 877073b: Run Bugtrail on your own server: `create-bugtrail --on docker` makes a project with its own Postgres, and `--on node` one
  for Node.js alone. New package `bugtrail-runtime-node`, which also puts Bugtrail on a path of an Express, Fastify or other Node.js
  app. There are a Docker image and files for Kubernetes. The `bugtrail` commands work there without wrangler.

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

- ad036c9: A new install has no `npm audit` warnings: it uses a version of `ws`, a part of wrangler, without the known problems.
  For an existing one, add `"overrides": { "miniflare": { "ws": "^8.23.4" } }` to its `package.json` and run `npm install`.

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
