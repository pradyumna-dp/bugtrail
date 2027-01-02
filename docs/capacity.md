# How big a database do you need?

Each event takes about 2 KB, with its share of the indexes. The space you need is:

    events a day × days you keep them × 2 KB

The days are `retention.eventDays`, 30 unless you change it. A repeat of a stored event within a minute is
counted but not stored, so it takes almost no room.

| Events a day | Stored after 30 days | Space  |
| ------------ | -------------------- | ------ |
| 1,000        | 30,000               | 60 MB  |
| 10,000       | 300,000              | 600 MB |
| 100,000      | 3 million            | 6 GB   |
| 1 million    | 30 million           | 60 GB  |

Counting the users that an issue affected takes about 100 bytes for each user of each issue, until the issue is deleted.
Source maps need space on top, and so do backups your database provider keeps in the same space. Bugtrail acts at
90% of the maximum, so leave some room.

## Cloudflare D1

| Plan | One database holds | Roughly                                        |
| ---- | ------------------ | ---------------------------------------------- |
| Free | 500 MB             | 250,000 events, or 8,300 a day for 30 days     |
| Paid | 10 GB              | 5 million events, or 165,000 a day for 30 days |

The free plan also allows only 100,000 written rows a day across all your databases. One event writes several rows,
and deleting one writes a few more, so a busy install reaches that before it runs out of space. See
[D1's limits](https://developers.cloudflare.com/d1/platform/limits/) and
[pricing](https://developers.cloudflare.com/d1/platform/pricing/).

## Postgres, MySQL, SQLite and Turso

You decide how much errors may take: `create-bugtrail` asks for a number of GB, and 1 GB is about 500,000 events. Choose
less than your disk or plan holds. Postgres and MySQL keep the space of deleted errors for new ones, so their files can be
somewhat bigger than what Bugtrail shows. [Choose a database](databases.md)

## Settings

In `bugtrail.config.ts`:

```ts
limits: {
  maxDatabaseBytes: 500_000_000,
  whenFull: 'delete-oldest', // or 'refuse'
},
```

On your own server, set `BUGTRAIL_MAX_DATABASE_GB` and `BUGTRAIL_WHEN_FULL` in `.env` instead. [All settings](server.md#settings)

Your health page shows how full the database is. Real events can be larger or smaller than 2 KB, so check it after
a few days and adjust.
