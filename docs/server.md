# Run it on your own server

Bugtrail also runs without Cloudflare: with Docker, on Kubernetes, with Node.js alone, or inside a Node.js app you already
have. The dashboard, the SDKs and the commands are the same everywhere.

<!-- choose -->

| Way                                | Choose it when                                                                    | Start with                                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [Docker](#with-docker)             | You have a server with Docker. It brings its own Postgres                         | `npx create-bugtrail my-errors --on docker`                                                            |
| [Node.js](#with-nodejs)            | You want one process and a file, with nothing else to install                     | `npx create-bugtrail my-errors --on node`                                                              |
| [Kubernetes](#on-kubernetes)       | You have a cluster, and a Postgres database it can reach                          | The files in [deploy/kubernetes](https://github.com/pradyumna-dp/bugtrail/tree/main/deploy/kubernetes) |
| [Google Cloud Run](#the-image)     | You want a container without a server to look after, and have a Postgres database | `ghcr.io/pradyumna-dp/bugtrail`, our image                                                             |
| [Azure Container Apps](#the-image) | The same, on Azure                                                                | `ghcr.io/pradyumna-dp/bugtrail`, our image                                                             |
| [Your app](#inside-your-app)       | You want it on a path of an Express, Fastify or other Node.js app                 | The package [bugtrail-runtime-node](../packages/runtime-node)                                          |

## With Docker

```sh
npx create-bugtrail my-errors --on docker
cd my-errors
docker compose up -d
docker compose exec bugtrail bugtrail user invite you@example.com --owner
```

Open the link that the last command prints, and choose a password.

At first only the server itself can reach it, on port 8080. To put it on a domain with HTTPS, point the domain to your server
and write this in the file `.env`:

```text
BUGTRAIL_DOMAIN=errors.example.com
BUGTRAIL_URL=https://errors.example.com
BUGTRAIL_TRUSTED_PROXIES=1
COMPOSE_PROFILES=https
```

Then run `docker compose up -d` again. Caddy gets the certificate by itself; ports 80 and 443 have to be open.

### Without a domain

Logging in needs HTTPS, also when all you have is an IP address. Let's Encrypt gives certificates to public IPv4 addresses too, for
six days at a time, and Caddy renews them. Do the same as above, with the IP address in place of `errors.example.com`, and put
two more files next to `compose.yaml`. The first is `Caddyfile`, with your address in both places:

```text
{
  default_sni 203.0.113.10
}

https://203.0.113.10 {
  tls {
    issuer acme {
      profile shortlived
    }
  }
  reverse_proxy bugtrail:8080
}
```

The second is `compose.override.yaml`:

```yaml
services:
  https:
    command: caddy run --config /etc/caddy/Caddyfile
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
```

To only try it, you need neither. Run `ssh -L 8080:localhost:8080 you@203.0.113.10` on your computer, and open
`http://localhost:8080` there.

### A database of your own

To use a database of your own, put its address in `compose.yaml` as `BUGTRAIL_DATABASE_URL`, and take the service `database`
out.

### Back up and upgrade

A backup is two files: the database, and `.env`. Without the `BUGTRAIL_SECRET` in there, the addresses of your alerts cannot be
read again. Keep both away from this server.

```sh
docker compose exec -T database pg_dump -U bugtrail bugtrail > backup.sql
cp .env backup.env
```

To go back to it, which replaces everything that is in the database now:

```sh
docker compose stop bugtrail
docker compose exec -T database dropdb -U bugtrail --force bugtrail
docker compose exec -T database createdb -U bugtrail bugtrail
docker compose exec -T database psql -U bugtrail -q -v ON_ERROR_STOP=1 bugtrail < backup.sql > /dev/null
docker compose up -d
```

To upgrade, make a backup, raise the version of the image in `compose.yaml`, and run `docker compose up -d`. The new version adds
what it needs to the database before it starts. An older version may not work with that database any more, so to go back,
restore the backup as well.

## With Node.js

You need Node 22.19 or newer.

```sh
npx create-bugtrail my-errors --on node
cd my-errors
npm install
npx bugtrail migrate
npx bugtrail user invite you@example.com --owner
npm start
```

It listens on port 8080. Errors go into the file `bugtrail.db`, or with `--database` into Postgres, MySQL or Turso.

To keep it running on Linux, save this as `/etc/systemd/system/bugtrail.service`, with your own folder and user. Then run
`sudo systemctl enable --now bugtrail`.

```ini
[Unit]
Description=Bugtrail
After=network-online.target

[Service]
User=bugtrail
WorkingDirectory=/srv/my-errors
ExecStart=/usr/bin/node node_modules/bugtrail-runtime-node/dist/bin.js
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Put a proxy in front of it for HTTPS. With [Caddy](https://caddyserver.com), this is the whole `Caddyfile`:

```text
errors.example.com {
  reverse_proxy localhost:8080
}
```

Then set `BUGTRAIL_URL=https://errors.example.com` and `BUGTRAIL_TRUSTED_PROXIES=1` in `.env`, and `HOST=127.0.0.1` so that
nobody gets around the proxy.

To back up a file, stop Bugtrail and copy `bugtrail.db` and `.env`. For another database, use its own backup. To upgrade, raise
the version of the `bugtrail-*` packages in `package.json`, then run `npm install` and `npx bugtrail migrate`, and start it again.

## On Kubernetes

The files are in [deploy/kubernetes](https://github.com/pradyumna-dp/bugtrail/tree/main/deploy/kubernetes). They run two
parts from one image: `ingest` takes errors in and serves the dashboard, and `worker` stores what waits in the queue. Each can
have as many copies as you like. They need a Postgres database.

1. Copy the folder, and put your address in `settings.yaml`.

2. Create the secret. The first value is the address of your database; the second encrypts your alerts, so keep it:

   ```sh
   kubectl create secret generic bugtrail \
     --from-literal=BUGTRAIL_DATABASE_URL='postgres://user:password@host:5432/database' \
     --from-literal=BUGTRAIL_SECRET="$(openssl rand -hex 32)"
   ```

3. Start it, and create your login:

   ```sh
   kubectl apply -k deploy/kubernetes
   kubectl exec deploy/bugtrail-ingest -c bugtrail -- bugtrail user invite you@example.com --owner
   ```

4. Point your ingress or gateway to the service `bugtrail`, with HTTPS.

To upgrade, back up your database, raise `newTag` in `kustomization.yaml` and apply it again. New copies add what the database needs before they
start.

## Inside your app

```sh
npm install bugtrail-core bugtrail-runtime-node bugtrail-storage-postgres bugtrail-ui pg
```

```ts
import { createBugtrail } from 'bugtrail-core';
import { loadInterface, toNodeHandler } from 'bugtrail-runtime-node';
import { migrate, postgresDatabase, postgresStorage } from 'bugtrail-storage-postgres';
import express from 'express';
import { Pool } from 'pg';

const basePath = '/bugtrail';
const db = postgresDatabase(new Pool({ connectionString: process.env.DATABASE_URL }));
await migrate(db);
const bugtrail = createBugtrail({ storage: postgresStorage(db), basePath });

const app = express();
// Before express.json() and the like, which would read the body first.
app.use(basePath, toNodeHandler(bugtrail, { ui: loadInterface({ basePath }) }));

// Deletes old errors. Without this, nothing is ever deleted.
setInterval(() => bugtrail.runMaintenance().catch(console.error), 3_600_000);
```

Koa, Fastify and Node's own `http` take the same handler: `toNodeHandler(bugtrail)(request, response)`.
For the `bugtrail` commands, put the same address in `.env` as `BUGTRAIL_DATABASE_URL`.

## The image

`ghcr.io/pradyumna-dp/bugtrail` is for Intel and ARM, and has every database package. It runs as a user without rights, and
writes only to `/data`. The same image is on Docker Hub, as `pradyumnadp/bugtrail`. To try it with a file:

```sh
docker run -d -p 127.0.0.1:8080:8080 -v errors:/data \
  -e BUGTRAIL_DATABASE_URL=sqlite:/data/bugtrail.db -e BUGTRAIL_MIGRATE=true ghcr.io/pradyumna-dp/bugtrail
```

On Cloud Run and Container Apps, use a Postgres database, and keep at least one copy running with the processor always on, or
errors wait in the queue until the next request.

## Settings

They are environment variables. The server and the commands also read them from a file `.env` in the folder they start in.

| Variable                      | What it is                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BUGTRAIL_DATABASE_URL`       | Needed. `postgres://…`, `mysql://…`, `libsql://…`, or `sqlite:` and a path, such as `sqlite:./bugtrail.db`                                               |
| `BUGTRAIL_DATABASE_TOKEN`     | For Turso                                                                                                                                                |
| `BUGTRAIL_MAX_DATABASE_GB`    | How many GB errors may take. Default: 0.5                                                                                                                |
| `BUGTRAIL_WHEN_FULL`          | At 90% of that: `delete-oldest` or `refuse`. Without it, neither happens                                                                                 |
| `BUGTRAIL_MIGRATE`            | `true` adds what a new version needs to the database at the start. Otherwise run `bugtrail migrate`                                                      |
| `BUGTRAIL_SECRET`             | At least 32 characters. Encrypts the addresses and passwords of alerts, which do not work without it. `bugtrail secret` makes one                        |
| `BUGTRAIL_URL`                | The address people open, such as `https://errors.example.com`. Logins can fail without it when a proxy is in front                                       |
| `BUGTRAIL_TRUSTED_PROXIES`    | How many proxies of yours are in front. Without it, the address of the sender is that of the proxy. Too high a number lets senders make up their address |
| `PORT`, `HOST`                | Where it listens. Default: 8080, on every network                                                                                                        |
| `BUGTRAIL_ROLE`               | `all`, or `ingest` and `worker` on separate servers                                                                                                      |
| `BUGTRAIL_QUEUE`              | `postgres`, `redis://…`, the address of an SQS queue, or `none`. Default: `postgres` where that is the main database                                     |
| `BUGTRAIL_EVENTS_PER_MINUTE`  | For each ingest key, counted by each server on its own. Default: 100                                                                                     |
| `BUGTRAIL_MAX_EVENTS_PER_DAY` | For each project. Default: 5000                                                                                                                          |
| `BUGTRAIL_EVENT_DAYS`         | How long errors are kept. Default: 30                                                                                                                    |
| `BUGTRAIL_ISSUE_DAYS`         | How long issues are kept after they were last seen. Default: 90                                                                                          |
| `BUGTRAIL_CONFIG`             | A file for everything else, such as rules of your own                                                                                                    |

For [a database of its own for a project](databases.md#a-database-for-a-single-project), add its name to the first four:
`BUGTRAIL_DATABASE_URL_SHOP` is the database `shop`.

The file of `BUGTRAIL_CONFIG` changes what the variables said:

```ts
import type { BugtrailConfig } from 'bugtrail-core';

export default (config: BugtrailConfig): BugtrailConfig => ({
  ...config,
  scrubRules: [(text) => text.replaceAll(/\bEMP-\d+\b/g, '[employee]')],
});
```

## The queue

With Postgres, an error first goes into a queue, in a table of the same database, and the server stores it a moment later. That
keeps answers fast, and a failed try is repeated for about a day. Nothing needs to be set up.

After that day an error is set aside for 14 days. To try those again, run this in the database:

```sql
UPDATE bugtrail.queue_jobs SET gave_up = false, attempts = 0, due_at = 0 WHERE gave_up;
```

While the whole database is away, the queue is too. The server then answers 503, and the SDK in your app tries again for some
seconds. What it has to give up on is counted, and shown on the health page.

With the other databases, errors are stored right away, and one that fails is lost. Unless you give it another queue:

- **Redis 6 or newer, or Valkey:** `BUGTRAIL_QUEUE=redis://user:password@host:6379`, or `rediss://` with encryption. Turn on
  `appendonly` and set `maxmemory-policy noeviction` there, or it may lose what waits. It is also the choice for very many errors.
- **Amazon SQS:** `BUGTRAIL_QUEUE=https://sqs.eu-west-1.amazonaws.com/…`. Install `bugtrail-queue-sqs` and `@aws-sdk/client-sqs` next
  to Bugtrail; the Docker image does not have them.

## Is it well?

- `/healthz` answers 200 when the database works, and 503 when it does not.
- `/livez` only says that the process runs. Use this one to decide about a restart.
- On a stop (`SIGTERM`), the server finishes what it began, for up to 8 seconds.
