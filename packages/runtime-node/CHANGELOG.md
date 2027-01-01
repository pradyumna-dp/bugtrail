# bugtrail-runtime-node

## 0.6.0

### Patch Changes

- Updated dependencies [a29e812]
  - bugtrail-core@0.6.0
  - bugtrail-ui@0.6.0
  - bugtrail-queue-postgres@0.6.0
  - bugtrail-storage-mysql@0.6.0
  - bugtrail-storage-postgres@0.6.0
  - bugtrail-storage-sqlite@0.6.0

## 0.5.0

### Minor Changes

- 877073b: Run Bugtrail on your own server: `create-bugtrail --on docker` makes a project with its own Postgres, and `--on node` one
  for Node.js alone. New package `bugtrail-runtime-node`, which also puts Bugtrail on a path of an Express, Fastify or other Node.js
  app. There are a Docker image and files for Kubernetes. The `bugtrail` commands work there without wrangler.

### Patch Changes

- Updated dependencies [877073b]
  - bugtrail-queue-postgres@0.5.0
  - bugtrail-core@0.5.0
  - bugtrail-storage-postgres@0.5.0
  - bugtrail-storage-mysql@0.5.0
  - bugtrail-storage-sqlite@0.5.0
  - bugtrail-ui@0.5.0
