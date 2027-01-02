# Choose a database

`create-bugtrail` asks where your errors should be stored. Bugtrail works the same with each of them.

<!-- choose -->

| Database                        | Choose it when                                                | What you need                                                                             | Start with                                          |
| ------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------- |
| [Cloudflare D1](#cloudflare-d1) | You want the least work. This is the usual choice             | Nothing else: `deploy` creates it                                                         | `npx create-bugtrail my-errors`                     |
| [Postgres](#postgres-and-mysql) | You have one already, or expect more errors than D1 holds     | Version 14 or newer, such as on Neon, Supabase, Amazon RDS or a server of your own        | `npx create-bugtrail my-errors --database postgres` |
| [MySQL](#postgres-and-mysql)    | You have one already                                          | Version 8.0.19 or newer, such as on Amazon RDS or Google Cloud SQL. MariaDB does not work | `npx create-bugtrail my-errors --database mysql`    |
| [SQLite](#on-your-own-server)   | Bugtrail runs on a server of your own, and one file is enough | Nothing else. It does not work on Cloudflare; take D1 there                               | `npx create-bugtrail my-errors --on node`           |
| [Turso](#turso)                 | You like SQLite, and want it outside Cloudflare               | An account at [Turso](https://turso.tech), or your own libSQL server                      | `npx create-bugtrail my-errors --database turso`    |

Not sure? Take D1. [How big a database do you need?](capacity.md)

Choose a region near the people who use the dashboard. Each page asks the database a few questions in a row, so one on
another continent makes a page take half a second longer.

> [!IMPORTANT]
> There is no tool yet that moves errors from one database to another. With another one you start empty.

## Cloudflare D1

```sh
npx create-bugtrail my-errors
cd my-errors
npm install
npx wrangler login
npx bugtrail deploy
```

## Postgres and MySQL

1. Create a database for Bugtrail, with a user that has all rights on it. Cloudflare has to be able to reach it from the
   internet, over an encrypted connection.

2. Create the project:

   ```sh
   npx create-bugtrail my-errors --database postgres
   cd my-errors
   npm install
   ```

   For MySQL, write `mysql`.

3. Open the file `.env` in that folder, and put in the address that your database provider shows:

   ```text
   BUGTRAIL_DATABASE_URL=postgres://user:password@host:5432/database
   ```

   In the password, write `@ : / # ? %` as `%40 %3A %2F %23 %3F %25`.

4. Deploy:

   ```sh
   npx wrangler login
   npx bugtrail deploy
   ```

`deploy` adds Bugtrail's tables from your computer, then gives the address to
[Hyperdrive](https://developers.cloudflare.com/hyperdrive/), which keeps connections to your database open for the Worker. On
Cloudflare's free plan, Hyperdrive allows 100,000 queries a day. One event takes several, and so does each page of the
dashboard.

Bugtrail only touches its own tables, so it can share a database with an app. In Postgres they are in a schema called
`bugtrail`; in MySQL their names start with `bugtrail_`.

## Turso

```sh
turso db create errors
turso db show errors --url
turso db tokens create errors
npx create-bugtrail my-errors --database turso
```

Put the address and the token in the file `.env` of the new folder, as `BUGTRAIL_TURSO_URL` and `BUGTRAIL_TURSO_TOKEN`.
Then run `npm install`, `npx wrangler login` and `npx bugtrail deploy` there. `deploy` gives both to your Worker, as secrets.

## A database for a single project

One Bugtrail can use several databases, of any kind. Your first one stays the **main database**: it holds the projects, keys,
people and settings, and the errors of every project that has no database of its own. Give a project its own when it has far
more errors than the rest, or has to keep them in another place.

```sh
npx bugtrail database add shop --database postgres --size 5
```

This adds it to your settings files and prints what to install. Put its address in `.env`, as `BUGTRAIL_DATABASE_URL_SHOP`, and
then:

```sh
npx bugtrail deploy
npx bugtrail project create "Shop" --in shop --remote
```

The dashboard asks for the database too, when you create a project there. `npx bugtrail database list` shows all of them.

- **Choose well at the start.** A project stays in the database it was created in. There is no tool yet that moves one.
- **Each has its own space.** When one is full, only its own projects are affected. `--size` is how many GB it may take; change
  it later as `maxDatabaseBytes` in `bugtrail.config.ts`. Next to it, `whenFull` can be `'delete-oldest'` or `'refuse'` for
  this database alone. Without it, the one under `limits` counts.
- **When one is down,** its projects store nothing and the others go on. With a queue, events wait for about a day. The health
  page says which database it is.
- **Do not remove one** from the settings while a project uses it. Bugtrail then says that it is missing, and deletes nothing.
  Delete the project first, or put the database back.

## On your own server

With [Docker](server.md#with-docker), Bugtrail brings its own Postgres. With [Node.js](server.md#with-nodejs), it stores errors in SQLite,
a file next to it, or with `--database` in Postgres, MySQL or Turso.

The setting `BUGTRAIL_DATABASE_URL` is the address, also for Turso and for a file:
`sqlite:./bugtrail.db`. [All settings](server.md#settings)

## Where the password is

- `.env` stays on your computer. The project's `.gitignore` leaves it out of Git; do not send it to anyone.
- `deploy` sends it to your own Cloudflare account, which keeps it encrypted and does not show it again. For Postgres and
  MySQL, other programs of your user on this computer could see it while that command runs.
- Bugtrail never prints it, and leaves it out of error messages.
- To change it, write the new one in `.env` and run `npx bugtrail deploy` again.
- In a script, such as on a build server, set an environment variable of the same name. It wins over the file.

## On your own computer

`npm run dev`, and every command without `--remote`, use a database on your computer:

- **D1:** there is nothing to do. Wrangler keeps it in the folder `.wrangler`.
- **Postgres and MySQL:** run one on your computer, and put its address in `.env`, after
  `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB=`. Wrangler insists on a user with a password.
- **Turso:** run `turso dev --db-file local.db` in another terminal. The file `.dev.vars` has its address already.

## If it does not connect

| It says                                 | Look at                                                                                                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `is not an address of a database`       | Special characters in the password. See the list above                                                                                                                    |
| `ECONNREFUSED`, or a timeout            | Whether the database runs, and whether its firewall lets your computer in                                                                                                 |
| `self-signed certificate`               | Save your provider's certificate, and set `NODE_EXTRA_CA_CERTS` to that file before you run the command                                                                   |
| `Could not connect Cloudflare to the …` | With `Timed Out`, the firewall lets your computer in, but not [Cloudflare](https://www.cloudflare.com/ips/). On Amazon RDS, that is an inbound rule of its security group |

## In a Worker you already have

`npx bugtrail init --database postgres` adds Bugtrail to an existing Cloudflare Worker with that database; `mysql` and
`turso` work too. It prints the rest of the steps.
