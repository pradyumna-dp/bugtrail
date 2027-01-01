# bugtrail-sdk-web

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
- 14d1c12: With `failedRequests: true`, requests of your app that the server failed or that got no answer are reported too. It is
  off by default.

### Patch Changes

- bugtrail-sdk-core@0.3.0

## 0.2.0

From this version on, the licence is Apache 2.0. Version 0.1.0 stays under the MIT licence.

### Minor Changes

- 7fcd8fe: Admins can find one person's events by user ID, install ID or text, see how many match, and delete
  them, under Settings > Delete data. The web SDK now keeps a random install ID in the browser and
  sends it with each event; `getInstallId()` reads it, and `installId: false` turns it off. Storage
  adapters have two new methods, `countEvents` and `deleteEvents`.

### Patch Changes

- Updated dependencies [7fcd8fe]
- Updated dependencies [2517d35]
  - bugtrail-sdk-core@0.2.0

## 0.1.0

### Minor Changes

- a01bef6: First release. Web apps send their errors to a Worker on your own Cloudflare account. It removes sensitive data, groups the errors into issues and stores them in D1. A web interface shows them with charts, search, statuses and accounts for your team.
