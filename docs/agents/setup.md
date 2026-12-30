# Set up Bugtrail: instructions for coding agents

You are adding [Bugtrail](https://github.com/pradyumna-dp/bugtrail), a self-hosted error tracker, to the project you
are working in. Follow these steps in order.

## Rules

- Show your plan and wait for a yes before you create cloud resources, change a database or deploy.
- Never print, log or commit a secret: read keys, agent keys, passwords, tokens. An **ingest** key is public and may
  ship in an app.
- Never ask the person to paste a secret into the chat. They set secrets themselves, in their own terminal.
- Change only what is needed, and follow the project's own style.

## 1. Look

Find out which apps this repository holds: web or React, Cloudflare Workers, Node.js, Android, or a Java backend
(Spring Boot has no SDK yet).

## 2. Find or make a Bugtrail

Ask whether there is one already. The prompt may give its address, a project ID and an ingest key; then go to step 3.

Otherwise ask which they want, and first tell them what the database holds: the free plan of Cloudflare D1 holds
500 MB, about 250,000 events (8,300 a day for 30 days); the paid plan 10 GB. Ask what should happen when it is full:
delete the oldest events, or refuse new ones.
[More on sizes](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/capacity.md).

**A service of its own** (the usual choice). In a new folder outside the app:

```sh
npx create-bugtrail my-errors --plan free --when-full delete-oldest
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

Other servers cannot host Bugtrail yet; they can only send to it.

Then create a project for the app, one for all its platforms, in the Bugtrail folder:

```sh
npx bugtrail project create "Shop" --origin https://shop.example.com --remote
```

This prints an ingest key and a read key. Tell the person to save the read key; do not repeat it.

## 3. Add the SDK to each app

Each SDK's page shows the few lines it needs:
[web](https://www.npmjs.com/package/bugtrail-sdk-web),
[React](https://www.npmjs.com/package/bugtrail-sdk-react),
[Node.js](https://www.npmjs.com/package/bugtrail-sdk-node),
[Workers](https://www.npmjs.com/package/bugtrail-sdk-workers),
[Android](https://github.com/pradyumna-dp/bugtrail/tree/main/jvm/bugtrail-android).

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
`BUGTRAIL_AGENT_KEY` where they start you.

## 5. Check

Send one test error from each platform. Confirm each arrived: with the `check_setup` tool if your key has the Setup
permission, otherwise with `search_issues`, or ask the person to look in Bugtrail. Then remove the test code.

With consent, add this to the project's `AGENTS.md`:

```md
Errors of this app are in Bugtrail. Look them up with its MCP tools, and follow
https://pradyumna-dp.github.io/bugtrail/agents/fix.md when fixing one.
```

End by saying what you changed, what you checked, and what is left for the person.
