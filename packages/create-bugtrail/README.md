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

It asks two questions, which you can also answer with flags:

- `--plan free` or `--plan paid`: your Cloudflare plan, which sets how much the database holds.
- `--when-full delete-oldest` or `--when-full refuse`: what happens when the database is nearly full.

A script gets `free` and `delete-oldest`. Both can be changed later in `bugtrail.config.ts`. See
[how big a database you need](https://github.com/pradyumna-dp/bugtrail/blob/main/docs/capacity.md).
