---

'bugtrail-core': patch
'bugtrail-storage-d1': patch
'bugtrail-ui': patch
'bugtrail-testkit': patch
'create-bugtrail': patch
---

The health page shows the size of the database and warns when it is 80% full. Set `limits.maxDatabaseBytes` on Cloudflare's paid plan; the default is the free plan's 500 MB.
