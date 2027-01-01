# bugtrail-sdk-react

## 0.7.0

### Patch Changes

- bugtrail-sdk-web@0.7.0

## 0.6.0

### Patch Changes

- bugtrail-sdk-web@0.6.0

## 0.5.0

### Patch Changes

- bugtrail-sdk-web@0.5.0

## 0.4.0

### Patch Changes

- bugtrail-sdk-web@0.4.0

## 0.3.0

### Minor Changes

- 144676f: With source maps, the components that led to a React error have their real names instead of the short ones from the
  build. The SDK sends where each component is, so update Bugtrail before the SDK: an older one shows the places too.
- 443a9ad: Every SDK, Android included, counts the errors it had to give up on and tells the server with the next one that arrives.
  The health page shows them by project and platform. Storage adapters need the new `addLost` and `listLost`. Run
  `bugtrail deploy` to apply the new migration.
- 14d1c12: With `failedRequests: true`, requests of your app that the server failed or that got no answer are reported too. It is
  off by default.

### Patch Changes

- Updated dependencies [443a9ad]
- Updated dependencies [14d1c12]
  - bugtrail-sdk-web@0.3.0

## 0.2.0

From this version on, the licence is Apache 2.0. Version 0.1.0 stays under the MIT licence.

### Minor Changes

- 7fcd8fe: Admins can find one person's events by user ID, install ID or text, see how many match, and delete
  them, under Settings > Delete data. The web SDK now keeps a random install ID in the browser and
  sends it with each event; `getInstallId()` reads it, and `installId: false` turns it off. Storage
  adapters have two new methods, `countEvents` and `deleteEvents`.

### Patch Changes

- Updated dependencies [7fcd8fe]
  - bugtrail-sdk-web@0.2.0

## 0.1.0

First release.
