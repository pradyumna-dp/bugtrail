import { runStorageAdapterTests } from 'bugtrail-testkit';
import { describe } from 'vitest';
import { migrate, mysqlStorage } from '../src/index.js';
import { newDatabase, SERVER } from './server.js';

describe.runIf(SERVER)('on a real server', () => {
  runStorageAdapterTests({
    name: 'MySQL',
    async createStorage() {
      const { db } = await newDatabase();
      await migrate(db);
      return mysqlStorage(db);
    },
  });
});
