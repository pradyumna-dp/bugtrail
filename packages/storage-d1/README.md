<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-storage-d1</h1>

<p><strong>Keep your errors in your own Cloudflare D1 database.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-storage-d1"><img src="https://img.shields.io/npm/v/bugtrail-storage-d1?color=2c5bf2" alt="Version on npm"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml"><img src="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-green" alt="Licence: Apache 2.0"></a>
</p>

<p>
<a href="https://github.com/pradyumna-dp/bugtrail#readme">What is Bugtrail?</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#get-started">Get started</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#packages">All packages</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail/issues">Report a problem</a>
</p>

</div>

> Part of [Bugtrail](https://github.com/pradyumna-dp/bugtrail), open-source error tracking that runs in your own cloud. Your errors stay with you.

```ts
import { d1Storage, migrate } from 'bugtrail-storage-d1';

await migrate(env.DB); // from a deploy script, before each release
const storage = d1Storage(env.DB);
```

Every table starts with `bugtrail_`. In a database shared with an app, Bugtrail's migrations add and
change only those tables, but they do run in that database on each upgrade.

The SQL lives in `migrations/`. Never edit a released file; add the next number instead.
`pnpm build` turns the files into `src/migrations.generated.ts`.
