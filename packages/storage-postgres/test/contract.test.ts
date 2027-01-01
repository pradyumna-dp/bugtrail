import { runStorageAdapterTests } from 'bugtrail-testkit';
import { describe } from 'vitest';
import { migrate, postgresStorage } from '../src/index.js';
import { newDatabase, SERVER } from './server.js';

describe.runIf(SERVER)('on a real server', () => {
  runStorageAdapterTests({
    name: 'Postgres',
    async createStorage() {
      const { db } = await newDatabase();
      await migrate(db);
      return postgresStorage(db);
    },
  });
});
