# Contributing

Bug reports, ideas and pull requests are welcome.

- **Found a bug?** [Open an issue](https://github.com/pradyumna-dp/bugtrail/issues) with what you did, what happened and
  what you expected.
- **Found a security problem?** Report it privately, as described in [SECURITY.md](SECURITY.md).
- **Planning something bigger?** Open an issue first, so that we agree on the way before you spend time on it. The
  [plans](README.md#coming-soon) show where Bugtrail is going.

## Set up

You need Node 22.19 or newer and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm check
```

[Try it on your computer](README.md#try-it-on-your-computer) shows how to run Bugtrail with sample data. The Android SDK
needs Java and the Android SDK; see [jvm](jvm).

## Before you open a pull request

| Command              | What it does                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `pnpm format`        | Fixes the formatting                                                                      |
| `pnpm check`         | Builds, lints, type-checks and runs every test                                            |
| `pnpm site`          | Rebuilds the documentation site in `docs/` from the guides and READMEs; commit the result |
| `pnpm test:template` | Creates a project from the packed packages and sends an error through it                  |
| `pnpm changeset`     | Describes a change that users will notice; commit the file it creates                     |

- Keep a pull request to one subject, and add a test for what you change.
- To show a new product on the site with its logo, add it to [site/logos.mjs](site/logos.mjs). In a table after the comment
  `<!-- choose -->` it then becomes a card to choose, also on the front page. `pnpm site` says when a logo is missing.
- A new storage or queue adapter has to pass the shared tests in [bugtrail-testkit](packages/testkit).
- The tests of the Postgres and MySQL adapters need a server, and are skipped without one. CI always runs them. To run them
  yourself, set `BUGTRAIL_TEST_POSTGRES_URL`, such as `postgres://postgres@127.0.0.1:5432/postgres`, or
  `BUGTRAIL_TEST_MYSQL_URL`, such as `mysql://root@127.0.0.1:3306`, to a server for tests: they make new databases on it and
  delete those at the end.
- Database migrations only ever add. The old version has to keep working while the new one is deployed.
- Never put real keys or personal data into code, tests or screenshots.

GitHub runs the same checks on your pull request. A maintainer has to start them.

Your contribution is published under the [Apache 2.0 licence](LICENSE).
