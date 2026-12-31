---
'bugtrail-core': minor
'bugtrail-ui': minor
'bugtrail-storage-d1': minor
'bugtrail-testkit': minor
'bugtrail-sdk-web': minor
'bugtrail-sdk-react': minor
'bugtrail-sdk-node': minor
'bugtrail-sdk-workers': minor
---

Every SDK, Android included, counts the errors it had to give up on and tells the server with the next one that arrives.
The health page shows them by project and platform. Storage adapters need the new `addLost` and `listLost`. Run
`bugtrail deploy` to apply the new migration.
