# Releasing

All packages share one version. Users see the notes in each package's `CHANGELOG.md`, which come from the
files `pnpm changeset` writes.

## The first release

npm lets a workflow publish only packages that already exist, so the first version goes out from a computer.
You need an [npm account](https://www.npmjs.com/signup) with two-factor authentication.

```sh
git switch main
git pull
pnpm install
pnpm check
npm login
pnpm changeset publish
git push --tags
```

`publish` skips versions that are already on npm, so after a failure you can run it again.

Then let the release workflow do it from now on. This needs npm 11.15 or newer. Run it for every package:

```sh
npm trust github <package> --repo pradyumna-dp/bugtrail --file release.yml --allow-stage-publish
```

npm forgets this permission unless the workflow uses it within two days, so do this step shortly before the
second release. Afterwards, choose "Require two-factor authentication and disallow tokens" in the publishing
settings of each package.

## Android

The Android library is not on Maven Central yet. That needs an account with the `io.github.pradyumna-dp` namespace and
a signing key. Its version is in `jvm/build.gradle.kts`; keep it the same as the npm packages.

## Every later release

1. On a branch, run `pnpm changeset version`. Check the notes, commit, and merge it into `main`.
2. On GitHub, open Actions > Release > Run workflow. It runs every check and sends the packages to npm.
3. Look at them with `npm stage list` or on npmjs.com, and approve them there. Only then are they public.

A published version cannot be replaced. To take one back, run `npm deprecate` and release a fixed version.
