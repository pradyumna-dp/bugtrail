# {{name}}

Error tracking with [Bugtrail](https://github.com/pradyumna-dp/bugtrail), on your own Cloudflare
account.

## Deploy

{{prepare}}

```sh
npm install
npx wrangler login
npx bugtrail deploy
npx bugtrail user invite you@example.com --owner --remote
```

`deploy` lists what it will create and asks first. The last command prints a link. Open it to choose a
password, then create your first project in the browser.

Forgot the password? Run the same `user invite` command again for a new link. Commit `wrangler.toml` and `bugtrail.json` afterwards; neither holds a secret.

## From the command line

```sh
npx bugtrail project create "My app" --origin https://app.example.com --remote
npx bugtrail issues --remote
npx bugtrail sourcemaps upload ../my-app/dist --release 1.0.0 --remote
```

The last one is optional. It makes errors from minified code show your own files and lines; see
[the guide](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/source-maps.md).

## Try it on this computer

{{local}}

```sh
npx bugtrail migrate
npx bugtrail user invite you@example.com --owner
npm run dev
```

Without `--remote`, every command except `deploy` uses a local database.

## Change settings

Limits and retention are in `bugtrail.config.ts`, including how much the database holds and what happens when it
is full. The rate limit is in both
`bugtrail.config.ts` and `wrangler.toml`; keep them the same. Run
`npx bugtrail deploy` afterwards.

{{password}}

## Upgrade

Raise the version of the `bugtrail-*` packages, then:

```sh
npm install
npx bugtrail deploy
```
