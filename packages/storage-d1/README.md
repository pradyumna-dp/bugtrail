# bugtrail-storage-d1

```ts
import { d1Storage, migrate } from 'bugtrail-storage-d1';

await migrate(env.DB); // from a deploy script, before each release
const storage = d1Storage(env.DB);
```

Every table starts with `bugtrail_`. In a database shared with an app, Bugtrail's migrations add and
change only those tables, but they do run in that database on each upgrade.

The SQL lives in `migrations/`. Never edit a released file; add the next number instead.
`pnpm build` turns the files into `src/migrations.generated.ts`.
