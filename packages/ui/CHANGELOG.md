# bugtrail-ui

## 0.1.1

### Patch Changes

- 76bc3eb: The health page shows the size of the database and warns when it is 80% full. Set `limits.maxDatabaseBytes` on Cloudflare's paid plan; the default is the free plan's 500 MB.
- 3c8f265: The list of issues no longer cuts the error message to a few letters on a narrow window: the chart column is left out instead.

## 0.1.0

### Minor Changes

- a01bef6: First release. Web apps send their errors to a Worker on your own Cloudflare account. It removes sensitive data, groups the errors into issues and stores them in D1. A web interface shows them with charts, search, statuses and accounts for your team.
