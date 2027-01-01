# bugtrail-runtime-workers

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

### Patch Changes

- Updated dependencies [ac613a8]
- Updated dependencies [8d2c36a]
  - bugtrail-core@0.4.0

## 0.3.0

### Minor Changes

- fd6f2fa: Alerts for new errors and for resolved ones that come back: to Slack and tools that take its format, Discord, Microsoft
  Teams, ntfy, any other tool with a signed webhook, and email through your own mail service. Addresses and passwords are
  stored encrypted, with a key that `bugtrail deploy` creates as the secret `BUGTRAIL_SECRET`. The new command
  `bugtrail secret` creates it by itself. Storage adapters need the new alert methods, and `recordEvent` returns `isNew`.
- 0fd3e33: Each project chooses what it keeps about people: user IDs, which are on, and IP addresses, which are off. Settings >
  Privacy says what that means under privacy laws. Run `bugtrail deploy` to apply the new migration.

### Patch Changes

- Updated dependencies [91ca9ff]
- Updated dependencies [fd6f2fa]
- Updated dependencies [144676f]
- Updated dependencies [443a9ad]
- Updated dependencies [70e6ba8]
- Updated dependencies [0fd3e33]
- Updated dependencies [877fa9f]
  - bugtrail-core@0.3.0

## 0.2.0

From this version on, the licence is Apache 2.0. Version 0.1.0 stays under the MIT licence.

### Patch Changes

- Updated dependencies [9adf046]
- Updated dependencies [2517d35]
- Updated dependencies [7fcd8fe]
- Updated dependencies [5ef9fd0]
- Updated dependencies [6db0cbc]
- Updated dependencies [e26bfa9]
- Updated dependencies [4f81b3c]
- Updated dependencies [33f4317]
  - bugtrail-core@0.2.0

## 0.1.0

### Minor Changes

- a01bef6: First release. Web apps send their errors to a Worker on your own Cloudflare account. It removes sensitive data, groups the errors into issues and stores them in D1. A web interface shows them with charts, search, statuses and accounts for your team.

### Patch Changes

- Updated dependencies [a01bef6]
  - bugtrail-core@0.1.0
