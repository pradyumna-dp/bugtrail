---
"bugtrail-core": minor
"bugtrail-storage-d1": minor
"bugtrail-ui": minor
"bugtrail-testkit": minor
"bugtrail-sdk-core": minor
"bugtrail-sdk-web": minor
"bugtrail-sdk-react": minor
---

Admins can find one person's events by user ID, install ID or text, see how many match, and delete
them, under Settings > Delete data. The web SDK now keeps a random install ID in the browser and
sends it with each event; `getInstallId()` reads it, and `installId: false` turns it off. Storage
adapters have two new methods, `countEvents` and `deleteEvents`.
