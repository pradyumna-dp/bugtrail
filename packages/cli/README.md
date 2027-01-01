<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-cli</h1>

<p><strong>Deploy Bugtrail and manage it, from your terminal.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-cli"><img src="https://img.shields.io/npm/v/bugtrail-cli?color=2c5bf2" alt="Version on npm"></a>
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

New here? Start with [create-bugtrail](https://www.npmjs.com/package/create-bugtrail), which makes the folder these commands run in.

## Everyday commands

```sh
npx bugtrail deploy                                  # create or upgrade; asks first
npx bugtrail user invite you@example.com --owner --remote
npx bugtrail project create "My app" --origin https://app.example.com --remote
npx bugtrail issues --remote                         # what is broken right now
```

## Keys, stack traces and agents

```sh
npx bugtrail key create --name android --android-app com.example.shop --remote
npx bugtrail key create --type read --name report --expires 30 --remote  # for 30 days
npx bugtrail sourcemaps upload ../my-app/dist --release 1.0.0 --remote
npx bugtrail mappings upload mapping.txt --release 1.0.0 --remote
npx bugtrail init                                    # add Bugtrail to an existing Worker, on /bugtrail
npx bugtrail database add shop --database postgres   # a database of its own, for single projects
npx bugtrail project create "Shop" --in shop --remote
npx bugtrail-cli mcp add claude --url https://errors.example.com   # in your app's folder
```

`npx bugtrail --help` lists every command. [Source maps](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/source-maps.md) are optional and make
errors from minified code readable.

![One issue in Bugtrail: counts, a chart, releases, environments and the stack trace](https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/issue-light.png)

## On your own server

Without a `wrangler.toml`, the commands use the database in `BUGTRAIL_DATABASE_URL`, from the environment or the file `.env`. There
is only one, so `--remote` is not needed: `npx bugtrail migrate`, `npx bugtrail user invite you@example.com --owner`.
[Run it on your own server](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md)

## Good to know

- **Your login, no tokens.** It runs the project's own wrangler, with your Cloudflare login.
- **Your database.** It works with Cloudflare D1, Postgres, MySQL and Turso. Their addresses and passwords are in `.env`, and
  are never printed. [Choose a database](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/databases.md)
- **Safe by default.** Every command except `deploy` uses the local database unless you pass `--remote`.
- **Safe to repeat.** `deploy` lists what it will create and asks first. It is also how you upgrade.
- **Made for scripts.** `--yes` skips questions and `--json` prints output to parse. New keys are printed, so keep that output out of logs.
