# {{name}}

Error tracking with [Bugtrail](https://github.com/pradyumna-dp/bugtrail), on your own server with Node.js.

## Start

{{prepare}}

```sh
npm install
npx bugtrail migrate
npx bugtrail user invite you@example.com --owner
npm start
```

The third command prints a link. Open it once the server runs, and choose a password. Then create your first project in
the browser.

Forgot the password? Run the same `user invite` command again for a new link.

## On a real server

Keep it running with your system's service manager, and put a proxy such as Caddy or nginx in front of it for HTTPS.
[This page](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md) shows both.

## From the command line

```sh
npx bugtrail project create "My app" --origin https://app.example.com
npx bugtrail issues
```

## Settings

They are in `.env`, and [this page](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md#settings) explains
each one. Start the server again after a change. Git leaves the file out, because it holds secrets.

## Upgrade

Make a backup of the database and raise the version of the `bugtrail-*` packages. Then:

```sh
npm install
npx bugtrail migrate
```

and start the server again.
