# bugtrail-testkit

```ts
import { runStorageAdapterTests } from 'bugtrail-testkit';

runStorageAdapterTests({ name: 'My database', createStorage: () => myStorage() });
```

Run it from a Vitest test file. An adapter that passes behaves the way `bugtrail-core` expects.

`runQueueAdapterTests({ name, createQueue })` does the same for queues.
