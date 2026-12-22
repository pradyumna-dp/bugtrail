# create-bugtrail

Creates a small project that runs Bugtrail on your own Cloudflare account.

```sh
npx create-bugtrail my-errors
cd my-errors
npm install
npx wrangler login
npx bugtrail deploy
```

The default works on Cloudflare's free plan. `--queue` adds a queue, so a short database failure does
not lose events; it is meant for the paid plan.
