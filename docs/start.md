# Get started

You need Node 22.19 or newer and a Cloudflare account. The free plan is enough to begin with. To use a server of your own instead, go to
[Run it on your own server](server.md); for AWS, Google or Azure, to [their functions](serverless.md).

> [!NOTE]
> Bugtrail is an early test version. It works, but expect changes between versions. Please
> [report what goes wrong](https://github.com/pradyumna-dp/bugtrail/issues).

## 1. Create your Bugtrail

Run this in a new folder, outside your app:

```sh
npx create-bugtrail my-errors
cd my-errors
npm install
```

It asks where Bugtrail should run; this page goes on with Cloudflare. Then it asks where to store your errors. Cloudflare D1 is the usual choice and needs nothing else; with Postgres, MySQL or Turso,
follow [their steps](databases.md) first. Then it asks how much the database holds, and what to do when it is nearly full:
delete the oldest errors, or refuse new ones. You can change both later in `bugtrail.config.ts`.
[How big a database do you need?](capacity.md)

## 2. Put it on your Cloudflare account

```sh
npx wrangler login
npx bugtrail deploy
```

`deploy` lists what it will create, such as a Worker and a database, and asks before it does anything. At the end it prints
the address of your Bugtrail.

## 3. Create your login

```sh
npx bugtrail user invite you@example.com --owner --remote
```

Open the link it prints and choose a password. Run the same command again if you ever forget it.

## 4. Connect your app

Create your first project in the dashboard. It makes an **ingest key** and shows the code for your platform. An ingest
key can only send errors, so it is safe inside a website or an app.

| Your app           | Guide                                                        |
| ------------------ | ------------------------------------------------------------ |
| A website          | [Web](../packages/sdk-web/README.md)                         |
| React 18 or 19     | [React](../packages/sdk-react/README.md)                     |
| Node.js, Express   | [Node.js](../packages/sdk-node/README.md)                    |
| Cloudflare Workers | [Workers](../packages/sdk-workers/README.md)                 |
| Android 6 or newer | [Android](../jvm/bugtrail-android/README.md)                 |
| Spring Boot        | [Spring Boot](../jvm/bugtrail-spring-boot-starter/README.md) |
| Go, Rust and more  | [OpenTelemetry](opentelemetry.md)                            |

A key that is limited to web addresses only works in a browser. Give servers and Android apps a key of their own,
without an address.

Would you rather have it done? The same page has a prompt for [your coding agent](coding-agents.md).

## 5. See your first error

Trigger an error in your app and open **Issues**. It appears within a few seconds. From here you can:

- [get told about new errors](alerts.md) by chat, phone or email
- [see your own files and lines](source-maps.md) instead of minified ones
- [choose what is kept about people](privacy.md)

## Add it to a Worker you already have

Bugtrail can also live inside an existing Cloudflare Worker, on the path `/bugtrail`. In that Worker's folder:

```sh
npm install bugtrail-core bugtrail-runtime-workers bugtrail-storage-d1 bugtrail-ui
npm install --save-dev bugtrail-cli wrangler @cloudflare/workers-types
npx bugtrail init
```

It writes a file of its own, and prints the lines to add to your Worker and the commands to run next.

This uses Cloudflare D1. For another database, leave out `bugtrail-storage-d1` and end with
`npx bugtrail init --database postgres`, or `mysql` or `turso`. It first tells you which packages to install.
[Choose a database](databases.md)

## Upgrade

Raise the version of the `bugtrail-*` packages in your Bugtrail folder, then:

```sh
npm install
npx bugtrail deploy
```

It adds what the new version needs to the database first. Before a big step, make a copy with
`npx wrangler d1 export <name> --remote --output backup.sql`. With another database, use its own backup.
