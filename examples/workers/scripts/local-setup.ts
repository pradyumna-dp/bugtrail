import type { D1Database } from '@cloudflare/workers-types';
import { createKey, createProject } from 'bugtrail-core';
import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { getPlatformProxy } from 'wrangler';

export interface LocalSetup {
  projectId: string;
  /** For web pages at the allowed origins. */
  ingestKey: string;
  /** For servers and mobile apps, which have no origin. */
  appKey: string;
  readKey: string;
}

export interface LocalSetupOptions {
  configPath: string;
  allowedOrigins: string[];
  /** Where wrangler keeps the local database. Defaults to the folder `wrangler dev` uses. */
  persistPath?: string;
}

/** Migrates the local D1 database and creates a project with two ingest keys and a read key. */
export async function setUpLocalDatabase(options: LocalSetupOptions): Promise<LocalSetup> {
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
    configPath: options.configPath,
    ...(options.persistPath && { persist: { path: options.persistPath } }),
  });
  try {
    await migrate(env.DB);
    const storage = d1Storage(env.DB);
    const project = await createProject(storage, { name: 'Example shop' });
    const projectIds = [project.id];
    const ingest = await createKey(storage, {
      type: 'ingest',
      name: 'web',
      projectIds,
      allowedOrigins: options.allowedOrigins,
    });
    const app = await createKey(storage, { type: 'ingest', name: 'apps', projectIds });
    const read = await createKey(storage, { type: 'read', name: 'local', projectIds });
    return { projectId: project.id, ingestKey: ingest.key, appKey: app.key, readKey: read.key };
  } finally {
    await dispose();
  }
}
