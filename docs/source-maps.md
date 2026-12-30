# Readable stack traces with source maps

**This is optional.** Every error arrives without it, with its message, page, release and count.

Browsers and Cloudflare Workers don't run the files you wrote. They run what your build tool made of them, so that is
what their stack traces name. A source map says which line of your code each piece came from.

|                         | Without source maps          | With source maps                        |
| ----------------------- | ---------------------------- | --------------------------------------- |
| Title of the issue      | `index.js`                   | `formatOrderDate (OrderHistory.tsx)`    |
| Top of the stack trace  | `index-B_QXxuP5.js:13:29284` | `formatOrderDate OrderHistory.tsx:9:23` |
| The same bug, new build | Can become a new issue       | Stays one issue                         |

## Do you need it?

| Your app                         | What to do                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| Web or React, minified           | [Upload source maps](#published-builds)                                               |
| Web or React, during development | [Add the Vite plugin](#development-with-vite), for exact lines                        |
| Cloudflare Workers               | [Upload source maps](#cloudflare-workers)                                             |
| Android, built with R8           | [Upload the mapping](../jvm/bugtrail-android/README.md#readable-stack-traces-with-r8) |
| Node                             | Nothing to upload. Start it with `node --enable-source-maps`                          |
| Android, minified with R8        | Not supported yet                                                                     |

You can start at any time, for one app or only some of its releases, and stop again.

## Published builds

### 1. Let your build tool write source maps

In Vite, in `vite.config.ts`:

```ts
export default defineConfig({
  build: { sourcemap: 'hidden' },
});
```

Other tools have a similar setting, such as `devtool: 'hidden-source-map'` in webpack. Bugtrail reads version 3 maps in a
`.map` file next to the script, or inside the script.

### 2. Give every build its own release

The release in `init` tells Bugtrail which source map belongs to an error:

```ts
init({ url: '…', key: '…', release: '1.4.0' });
```

Use a new one for every build you publish, such as your version number or the Git commit.

### 3. Upload after each build, before you publish it

Run this in your **Bugtrail folder**, the one made by `create-bugtrail`:

```sh
npx bugtrail sourcemaps upload ../my-app/dist --release 1.4.0 --remote
```

- Give the folder that your build tool writes to.
- `--release` must be exactly the text from `init`.
- With several projects, add `--project <id>`. `npx bugtrail project list --remote` prints the IDs.
- Without `--remote` it goes to the local database, for trying it out.

Errors that arrived earlier do not change, so upload first and publish second.

### 4. Keep the `.map` files off your website

They contain your source code, and anyone could download them. `'hidden'` only removes the link to them. Delete them
after the upload:

```sh
npx rimraf --glob "dist/**/*.map"
```

## Cloudflare Workers

Let wrangler write the built Worker to a folder, upload its source map, then deploy as usual:

```sh
npx wrangler deploy --dry-run --outdir dist
```

```sh
npx bugtrail sourcemaps upload ../my-worker/dist --release 1.4.0 --remote
```

The first command runs in your Worker's folder, the second in your Bugtrail folder.

## Development with Vite

Files and function names are right during development without any setup, but the lines are often a little off. The plugin
corrects them:

```ts
import { bugtrail } from 'bugtrail-sdk-react/vite'; // or 'bugtrail-sdk-web/vite'

export default defineConfig({
  plugins: [react(), bugtrail()],
});
```

It only works while Vite's development server runs, and adds nothing to your builds.

## What is stored

Positions, file names and function names, compressed in your own database. **Your source code is not uploaded.** A build with
1.5 MB of source maps takes about 0.2 MB.

```sh
npx bugtrail sourcemaps list --remote
```

```sh
npx bugtrail sourcemaps delete 1.4.0 --remote
```

Bugtrail deletes a source map on its own once no error has needed it for 90 days (`retention.issueDays`).

## To stop using it

Stop uploading, and remove the plugin from `vite.config.ts`. New releases then show built names again. Errors that are
already translated keep their readable stack traces.

## If a stack trace is still minified

| Check                              | How                                                                             |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| Is the release exactly the same?   | Compare the release on the error with `npx bugtrail sourcemaps list --remote`   |
| Did the error arrive first?        | Only errors after the upload are translated. Trigger it again                   |
| Is it the build you published?     | Build once, then upload and publish that same folder                            |
| Did the upload skip the file?      | The command lists skipped files and the reason                                  |
| Is only the function name missing? | A minifier can dissolve a small function in its caller. File and line are right |
