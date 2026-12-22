import { env } from 'cloudflare:workers';
import { runStorageAdapterTests } from 'bugtrail-testkit';
import { d1Storage, migrate } from '../src/index.js';

runStorageAdapterTests({
  name: 'D1',
  async createStorage() {
    await migrate(env.DB);
    return d1Storage(env.DB);
  },
});
