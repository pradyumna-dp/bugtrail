---
'bugtrail-core': minor
'bugtrail-ui': minor
'bugtrail-cli': minor
'bugtrail-storage-d1': minor
'bugtrail-runtime-workers': minor
'bugtrail-testkit': minor
---

Alerts for new errors and for resolved ones that come back: to Slack and tools that take its format, Discord, Microsoft
Teams, ntfy, any other tool with a signed webhook, and email through your own mail service. Addresses and passwords are
stored encrypted, with a key that `bugtrail deploy` creates as the secret `BUGTRAIL_SECRET`. The new command
`bugtrail secret` creates it by itself. Storage adapters need the new alert methods, and `recordEvent` returns `isNew`.
