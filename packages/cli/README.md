# bugtrail-cli

Deploys Bugtrail to your own Cloudflare account and manages its projects and keys. Run it in a folder
made by `create-bugtrail`.

```sh
npx bugtrail deploy
npx bugtrail user invite you@example.com --owner --remote
npx bugtrail project create "My app" --origin https://app.example.com --remote
npx bugtrail issues --remote
```

`npx bugtrail --help` lists every command.

- It runs the project's own wrangler, with your Cloudflare login. It never asks for a token.
- Every command except `deploy` uses the local database unless you pass `--remote`.
- `deploy` lists what it will create and asks first. It is also how you upgrade, and it is safe to run
  again after a failure.
- In a script, pass `--yes` to skip questions and `--json` for output to parse. `project create` and
  `key create` print secret keys, so keep their output out of logs.
