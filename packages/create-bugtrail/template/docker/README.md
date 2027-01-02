# {{name}}

Error tracking with [Bugtrail](https://github.com/pradyumna-dp/bugtrail), on your own server with Docker.

## Start

```sh
docker compose up -d
docker compose exec bugtrail bugtrail user invite you@example.com --owner
```

The last command prints a link. Open it to choose a password, then create your first project in the browser.

Forgot the password? Run the same `user invite` command again for a new link.

## Let other people and apps reach it

Until now only this computer can. With a domain that points to this server, put this in `.env`:

```text
BUGTRAIL_DOMAIN=errors.example.com
BUGTRAIL_URL=https://errors.example.com
BUGTRAIL_TRUSTED_PROXIES=1
COMPOSE_PROFILES=https
```

Then run `docker compose up -d` again. It gets a certificate by itself; ports 80 and 443 have to be open. With a proxy of
your own instead, leave out the last line and send its requests to port 8080.

No domain? [An IP address works too](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md#without-a-domain).

## From the command line

Every command of [bugtrail](https://github.com/pradyumna-dp/bugtrail/blob/main/packages/cli/README.md) works, after
`docker compose exec bugtrail`:

```sh
docker compose exec bugtrail bugtrail project create "My app" --origin https://app.example.com
docker compose exec bugtrail bugtrail issues
```

## Settings

They are in `.env`, and [this page](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md#settings) explains
each one. Run `docker compose up -d` after a change. Git leaves the file out, because it holds passwords.

## Upgrade

Make a backup, raise the version in `compose.yaml`, then start it again:

```sh
docker compose exec -T database pg_dump -U bugtrail bugtrail > backup.sql
cp .env backup.env
docker compose up -d
```

[How to go back to a backup](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md#back-up-and-upgrade).

`docker compose down` stops Bugtrail and keeps the errors. With `-v` it deletes them too.
