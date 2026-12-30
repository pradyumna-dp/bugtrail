<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-testkit</h1>

<p><strong>Prove that your own storage or queue adapter behaves.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-testkit"><img src="https://img.shields.io/npm/v/bugtrail-testkit?color=2c5bf2" alt="Version on npm"></a>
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
import { runStorageAdapterTests } from 'bugtrail-testkit';

runStorageAdapterTests({ name: 'My database', createStorage: () => myStorage() });
```

Run it from a Vitest test file. An adapter that passes behaves the way `bugtrail-core` expects.

`runQueueAdapterTests({ name, createQueue })` does the same for queues.
