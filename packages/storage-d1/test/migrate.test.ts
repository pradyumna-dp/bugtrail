import { env } from 'cloudflare:workers';
import { runMigrationTests } from '../../storage-sqlite/test/migration-tests.js';

runMigrationTests({ old: env.OLD_DB, db: env.EMPTY_DB });
