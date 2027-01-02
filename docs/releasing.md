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

A new package, such as `bugtrail-storage-sqlite` in 0.4.0 `bugtrail-runtime-node` and `bugtrail-queue-postgres` in 0.5.0, or
`bugtrail-queue-sqs`, `bugtrail-queue-redis`, `bugtrail-runtime-lambda` and `bugtrail-runtime-azure` in 0.7.0, has to go out once from your computer before the workflow can
publish it. After the version is merged, and before step 2 below:

```sh
git switch main
git pull
pnpm install
pnpm build
npm login
pnpm --filter bugtrail-storage-sqlite --filter bugtrail-storage-postgres --filter bugtrail-storage-mysql publish
npm trust github bugtrail-storage-sqlite --repo pradyumna-dp/bugtrail --file release.yml --allow-stage-publish
npm trust github bugtrail-storage-postgres --repo pradyumna-dp/bugtrail --file release.yml --allow-stage-publish
npm trust github bugtrail-storage-mysql --repo pradyumna-dp/bugtrail --file release.yml --allow-stage-publish
```

## Android

`bugtrail-android`, `bugtrail-spring-boot-starter` and `bugtrail-core` go to Maven Central, under `io.github.pradyumna-dp`. Their version is in
`jvm/build.gradle.kts`; keep it the same as the npm packages.

Once, on GitHub:

1. Under Settings > Environments, create `maven-central`. Add yourself as a required reviewer, and allow only the
   branch `main`.
2. Add these secrets to that environment:

| Secret                                             | What it is                                                                       |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| `MAVEN_CENTRAL_USERNAME`, `MAVEN_CENTRAL_PASSWORD` | A user token from [central.sonatype.com](https://central.sonatype.com/usertoken) |
| `SIGNING_IN_MEMORY_KEY`                            | The private key, from `gpg --export-secret-keys --armor <key ID>`                |
| `SIGNING_IN_MEMORY_KEY_PASSWORD`                   | The password of that key                                                         |

Copy the whole private key, from `-----BEGIN PGP PRIVATE KEY BLOCK-----` to `-----END PGP PRIVATE KEY BLOCK-----`, with its
line breaks. On Windows, Git brings its own `gpg` that does not know your keys; if yours prints nothing, call the one from
GnuPG by its full path.

The public key has to be on a [key server](https://keyserver.ubuntu.com).

For every release, open Actions > Release Android > Run workflow on `main`, and approve it. It runs the checks, then
publishes. The packages appear on Maven Central some minutes later.

## Docker

The image goes to two places: GitHub's own registry, as `ghcr.io/pradyumna-dp/bugtrail`, and Docker Hub, as
`pradyumnadp/bugtrail`.

Once, for Docker Hub:

1. On [Docker Hub](https://app.docker.com/settings/personal-access-tokens), create a personal access token with the
   permission **Read & Write**.
2. On GitHub, under Settings > Environments, create `docker-hub`. Add yourself as a required reviewer, and allow only the
   branch `main`.
3. In that environment, add your Docker Hub user name as the variable `DOCKERHUB_USERNAME`, and the token as the secret
   `DOCKERHUB_TOKEN`.

For every release, open Actions > Release Docker > Run workflow on `main`, and approve it. It takes the version from the packages. If one of the two
places fails, run it again: it publishes only what is missing.

After the first time, open the package on your GitHub profile, and under Package settings make it public. On Docker Hub, check
that the repository is public too.

## Every later release

1. On a branch, run `pnpm changeset version`. Put the new number in `jvm/build.gradle.kts` and in the Android
   and Spring Boot install lines, in `deploy/kubernetes/kustomization.yaml`, and in the `package.json` of the three cloud
   examples: `README.md`, `jvm/bugtrail-spring-boot-starter/README.md`, `jvm/bugtrail-android/README.md`, `examples/android/build.gradle.kts` and
   `packages/ui/src/setup-guides.ts`. Check the notes, commit, and merge it into `main`.
2. On GitHub, open Actions > Release > Run workflow. It runs every check and sends the packages to npm.
3. Look at them with `npm stage list` or on npmjs.com, and approve them there. Only then are they public.
4. Release Android and Docker with the same version, as above.

A published version cannot be replaced. To take one back, run `npm deprecate` and release a fixed version.
