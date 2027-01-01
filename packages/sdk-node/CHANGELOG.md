# bugtrail-sdk-node

## 0.7.0

### Patch Changes

- bugtrail-sdk-core@0.7.0

## 0.6.0

### Patch Changes

- bugtrail-sdk-core@0.6.0

## 0.5.0

### Patch Changes

- bugtrail-sdk-core@0.5.0

## 0.4.0

### Patch Changes

- bugtrail-sdk-core@0.4.0

## 0.3.0

### Minor Changes

- 443a9ad: Every SDK, Android included, counts the errors it had to give up on and tells the server with the next one that arrives.
  The health page shows them by project and platform. Storage adapters need the new `addLost` and `listLost`. Run
  `bugtrail deploy` to apply the new migration.

### Patch Changes

- bugtrail-sdk-core@0.3.0

## 0.2.0

From this version on, the licence is Apache 2.0. Version 0.1.0 stays under the MIT licence.

### Patch Changes

- 2517d35: The Node SDK names files from the folder the app was started in, such as `src/orders.ts`, not by their full path. Full paths could hold a user name, and split one error into an issue for each machine. Errors from Node apps that were reported before start new issues once.
- Updated dependencies [7fcd8fe]
- Updated dependencies [2517d35]
  - bugtrail-sdk-core@0.2.0

## 0.1.0

First release.
