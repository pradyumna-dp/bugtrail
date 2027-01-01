# Set up Bugtrail: instructions for coding agents

You are adding [Bugtrail](https://github.com/pradyumna-dp/bugtrail), a self-hosted error tracker, to the project you
are working in. Follow these steps in order.

Read the whole page. If your web reader gives you only a summary, download the file and read that, for example with
`curl -sL https://pradyumna-dp.github.io/bugtrail/agents/setup.md`.

## Rules

- Show your plan and wait for a yes before you create cloud resources, change a database or deploy.
- Never print, log or commit a secret: read keys, agent keys, passwords, tokens. An **ingest** key is public and may
  ship in an app.
- Never ask the person to paste a secret into the chat. They set secrets themselves, in their own terminal.
- Change only what is needed, and follow the project's own style.

## 1. Look

Find out which apps this repository holds: web or React, Cloudflare Workers, Node.js, Android, Spring Boot, or a
backend in Go, Rust, Python or another language.

## 2. Find or make a Bugtrail

Ask whether there is one already. The prompt may give its address, a project ID and an ingest key; then go to step 3.

Otherwise ask which they want, and first tell them what the database holds: the free plan of Cloudflare D1 holds
500 MB, about 250,000 events (8,300 a day for 30 days); the paid plan 10 GB. Ask what should happen when it is full:
delete the oldest events, or refuse new ones. If they would rather use their own Postgres, MySQL or Turso database, follow
[these steps](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/databases.md), and let them write the address and the
password into `.env` themselves.
[More on sizes](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/capacity.md).

**A service of its own** (the usual choice). In a new folder outside the app:

```sh
npx create-bugtrail my-errors --database d1 --plan free --when-full delete-oldest
cd my-errors
npm install
npx wrangler login
npx bugtrail deploy --yes
npx bugtrail user invite their@email --owner --remote
```

`wrangler login` and the invitation link are for the person to open. `deploy` prints what it will create.

**Inside an existing Cloudflare Worker**, on the path `/bugtrail`. In that Worker's folder:

```sh
npm install bugtrail-core bugtrail-runtime-workers bugtrail-storage-d1 bugtrail-ui
npm install --save-dev bugtrail-cli wrangler @cloudflare/workers-types
npx bugtrail init
```

It prints the lines to add to the Worker and the commands to run next; do both. A Worker cannot send requests to
itself, so to report its own errors with `bugtrail-sdk-workers`, pass
`service: { fetch: (url, options) => bugtrail.fetch(new Request(url, options), env, ctx) }`.

**On their own server**, with Docker, Kubernetes or Node.js: follow
[this guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/server.md). The commands below then need no `--remote`, and with
Docker they start with `docker compose exec bugtrail bugtrail` in place of `npx bugtrail`.

**On AWS Lambda, Google Cloud Functions or Azure Functions**: follow
[this guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/serverless.md).

Then create a project for the app, one for all its platforms, in the Bugtrail folder:

```sh
npx bugtrail project create "Shop" --origin https://shop.example.com --remote
```

This prints an ingest key and a read key. Tell the person to save the read key; do not repeat it.

## 3. Add the SDK to each app

**Servers need their own ingest key.** A key that is limited to web addresses works only in a browser. A server
(Node.js or a Worker) sends no address, so it is refused with `403 origin_not_allowed`. Make a second key with no
address:

```sh
npx bugtrail key create --name server --project <project id> --remote
```

Without a Bugtrail folder here, ask the person to create it under Settings > Keys, leaving the web addresses empty. An
ingest key is public, so they may give it to you.

Each SDK's page shows the few lines it needs:
[web](https://www.npmjs.com/package/bugtrail-sdk-web),
[React](https://www.npmjs.com/package/bugtrail-sdk-react),
[Node.js](https://www.npmjs.com/package/bugtrail-sdk-node),
[Workers](https://www.npmjs.com/package/bugtrail-sdk-workers),
[Android](https://github.com/pradyumna-dp/bugtrail/tree/main/jvm/bugtrail-android).

- Spring Boot needs only a [starter](https://github.com/pradyumna-dp/bugtrail/tree/main/jvm/bugtrail-spring-boot-starter) and two
  settings.
- Go, Rust, Python, .NET, Ruby and PHP report through OpenTelemetry; follow
  [this guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/opentelemetry.md).
- Set `release` to the app's version, and `environment`.
- Give Android its own ingest key, limited to its package name:
  `npx bugtrail key create --name android --android-app com.example.shop --remote`.
- Report errors the app already catches and only logs, with `captureException`.
- For readable stack traces, upload [source maps](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/source-maps.md)
  after each build, or for Android with R8 the
  [mapping](https://github.com/pradyumna-dp/bugtrail/tree/main/jvm/bugtrail-android#readable-stack-traces-with-r8).

## 4. Connect yourself

In the app's folder:

```sh
npx bugtrail-cli mcp add claude --url https://errors.example.com
```

Use `codex` or `antigravity` for those. Then the person creates an agent key, under Settings > Keys, and sets it as
`BUGTRAIL_AGENT_KEY` where they start you. An agent key is secret: give them the command and let them run it in their
own terminal. If they paste the key to you, do not use it; ask them to revoke it and create another.

In PowerShell, which saves it for their Windows user:

```powershell
[Environment]::SetEnvironmentVariable('BUGTRAIL_AGENT_KEY', [Net.NetworkCredential]::new('', (Read-Host 'Agent key' -AsSecureString)).Password, 'User')
```

In bash or zsh, for this terminal:

```sh
printf 'Agent key: ' && read -rs BUGTRAIL_AGENT_KEY && export BUGTRAIL_AGENT_KEY
```

Then they restart you so that you see it. A desktop app must be quit completely first, and one that does not start
from a terminal does not see a variable set only there.

## 5. Check

Send one test error from each platform. Confirm each arrived: with the `check_setup` tool if your key has the Setup
permission, otherwise with `search_issues`, or ask the person to look in Bugtrail. Then remove the test code.

With consent, add this to the project's `AGENTS.md`:

```md
Errors of this app are in Bugtrail. Look them up with its MCP tools, and follow
https://pradyumna-dp.github.io/bugtrail/agents/fix.md when fixing one.
```

End by saying what you changed, what you checked, and what is left for the person. Say for each of these whether you
did it, and if not, why: source maps or the R8 mapping, the MCP connection, and the lines in `AGENTS.md`.
