# bugtrail-storage-sqlite

## 0.7.0

### Patch Changes

- bugtrail-core@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [a29e812]
  - bugtrail-core@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [877073b]
  - bugtrail-core@0.5.0

## 0.4.0

### Minor Changes

- 8d2c36a: A project can keep its errors in a database of its own, of any kind: `bugtrail database add shop --database postgres`, then
  `bugtrail project create "Shop" --in shop`, or choose it in the dashboard. Each database has its own space, and one that
  is down does not affect the projects in the others. Run `bugtrail deploy` to apply the new migration. Storage adapters need
  the new `removeProjectKeys`, and keep the `database` of a project.
- 5c96519: New package `bugtrail-storage-sqlite`: keep errors in a SQLite file on your own server, or in a database on Turso.
  `bugtrail-storage-d1` now takes its SQL from there. Nothing changes for an existing install; only the `migrations`
  folder moved to the new package.

### Patch Changes

- Updated dependencies [ac613a8]
- Updated dependencies [8d2c36a]
  - bugtrail-core@0.4.0
