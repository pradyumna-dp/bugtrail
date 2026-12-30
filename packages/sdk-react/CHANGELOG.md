# bugtrail-sdk-react

## 0.2.0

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
