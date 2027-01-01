# bugtrail-storage-postgres

## 0.7.0

### Patch Changes

- bugtrail-core@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [a29e812]
  - bugtrail-core@0.6.0

## 0.5.0

### Minor Changes

- 877073b: New package `bugtrail-queue-postgres`: a queue in the same Postgres database, for servers. With Postgres, a migration adds
  its table: run `bugtrail deploy` or `bugtrail migrate`. `bugtrail-core` has `consumeQueue`, which other queues can build on.

### Patch Changes

- Updated dependencies [877073b]
  - bugtrail-core@0.5.0

## 0.4.0

### Minor Changes

- 102fc33: New package `bugtrail-storage-postgres`: keep errors in Postgres 14 or newer, on a server or in a Worker through Hyperdrive.

### Patch Changes

- Updated dependencies [ac613a8]
- Updated dependencies [8d2c36a]
  - bugtrail-core@0.4.0
