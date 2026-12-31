---
'bugtrail-core': minor
'bugtrail-ui': minor
'bugtrail-storage-d1': minor
'bugtrail-testkit': minor
---

Issues show how many users they affected, by user ID or else by install ID. Counting starts with this version. Storage
adapters need a new `forgetPerson`, and get the `person` of each event. Run `bugtrail deploy` to apply the new migration.
