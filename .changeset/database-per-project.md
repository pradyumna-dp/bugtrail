---
"bugtrail-core": minor
"bugtrail-cli": minor
"bugtrail-ui": minor
"bugtrail-storage-d1": minor
"bugtrail-storage-sqlite": minor
"bugtrail-testkit": minor
"create-bugtrail": minor
---

A project can keep its errors in a database of its own, of any kind: `bugtrail database add shop --database postgres`, then
`bugtrail project create "Shop" --in shop`, or choose it in the dashboard. Each database has its own space, and one that
is down does not affect the projects in the others. Run `bugtrail deploy` to apply the new migration. Storage adapters need
the new `removeProjectKeys`, and keep the `database` of a project.
