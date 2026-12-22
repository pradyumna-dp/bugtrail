# {{name}}

Error tracking with [Bugtrail](https://github.com/pradyumna-dp/bugtrail), on your own Cloudflare
account.

## Deploy

```sh
npm install
npx wrangler login
npx bugtrail deploy
npx bugtrail project create "My app" --origin https://app.example.com --remote
```

`deploy` lists what it will create and asks first. The last command prints the keys and the code to
add to your app. Commit `wrangler.toml` and `bugtrail.json` afterwards; neither holds a secret.

## Look at your issues

```sh
npx bugtrail issues --remote
```

## Try it on this computer

```sh
npx bugtrail migrate
npx bugtrail project create "Test"
npm run dev
```

Without `--remote`, every command except `deploy` uses a local database.

## Change settings

Limits and retention are in `bugtrail.config.ts`. The rate limit is in both
`bugtrail.config.ts` and `wrangler.toml`; keep them the same. Run
`npx bugtrail deploy` afterwards.

## Upgrade

Raise the version of the `bugtrail-*` packages, then:

```sh
npm install
npx bugtrail deploy
```
