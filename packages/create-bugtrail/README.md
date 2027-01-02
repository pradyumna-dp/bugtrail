<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>create-bugtrail</h1>

<p><strong>Your own error tracker, on your Cloudflare account or your own server, in a few minutes.</strong></p>

<p>
<a href="https://www.npmjs.com/package/create-bugtrail"><img src="https://img.shields.io/npm/v/create-bugtrail?color=2c5bf2" alt="Version on npm"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml"><img src="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-green" alt="Licence: Apache 2.0"></a>
</p>

<p>
<a href="https://github.com/pradyumna-dp/bugtrail#readme">What is Bugtrail?</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#get-started">Get started</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#packages">All packages</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail/issues">Report a problem</a>
</p>

</div>

> Part of [Bugtrail](https://github.com/pradyumna-dp/bugtrail), open-source error tracking that runs in your own cloud. Your errors stay with you.

## Start here

```sh
npx create-bugtrail my-errors
cd my-errors
npm install
npx wrangler login
npx bugtrail deploy
npx bugtrail user invite you@example.com --owner --remote
```

The last command prints a link. Open it, choose a password, create a project, and Bugtrail shows you the code for your
app. You need Node 22.19 or newer; Cloudflare's free plan is enough.

## On your own server

```sh
npx create-bugtrail my-errors --on docker
cd my-errors
docker compose up -d
docker compose exec bugtrail bugtrail user invite you@example.com --owner
```

It brings its own Postgres. `--on node` is for Node.js without Docker.
[The guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md) also covers HTTPS, backups and Kubernetes.

![The issues page of Bugtrail: a chart of events over time above a list of grouped errors](https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/issues-light.png)

## What you get

- **Issues, not logs.** A thousand copies of an error become one issue, with its count, releases and history.
- **Every side of your app.** Web, React, Node.js, Cloudflare Workers and Android report to one place.
- **Readable stack traces.** Source maps for JavaScript, R8 mappings for Android.
- **Help from your coding agent.** Set up from one prompt; read errors over MCP.
- **Privacy by default.** Emails, passwords, tokens and card-like numbers are removed before storing.
- **Where you want it.** On Cloudflare there is no server to look after. With Docker or Node.js, it runs on a server of your own.

## Options

The default works on Cloudflare's free plan. There, `--queue` adds a queue, so a short database failure does not lose events;
it is meant for the paid plan.

It asks a few questions, which you can also answer with flags:

- `--on cloudflare`, `docker` or `node`: where it runs.
- `--database d1`, `postgres`, `mysql` or `turso`: where errors are stored. D1 needs nothing else, and neither does `sqlite`, a
  file, which is the default with `--on node`. With `--on docker`, leave this out. For the others, see
  [how to set each one up](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/databases.md).
- `--plan free` or `--plan paid`: with D1, your Cloudflare plan, which sets how much the database holds.
- `--size 1`: with another database, how many GB errors may take in it.
- `--when-full delete-oldest` or `--when-full refuse`: what happens when the database is nearly full.

A script gets `cloudflare`, `d1`, `free` and `delete-oldest`. The sizes and the last one can be changed later, in `bugtrail.config.ts`
or, on a server, in `.env`. See
[how big a database you need](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/capacity.md).
