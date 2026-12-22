import type { D1Database } from '@cloudflare/workers-types';
import { createKey, createProject } from 'bugtrail-core';
import { d1Storage, migrate } from 'bugtrail-storage-d1';
import { getPlatformProxy } from 'wrangler';

export interface LocalSetup {
  projectId: string;
  ingestKey: string;
  readKey: string;
}

export interface LocalSetupOptions {
  configPath: string;
  allowedOrigins: string[];
  /** Where wrangler keeps the local database. Defaults to the folder `wrangler dev` uses. */
  persistPath?: string;
}

/** Migrates the local D1 database and creates a project with one ingest and one read key. */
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
    const read = await createKey(storage, { type: 'read', name: 'local', projectIds });
    return { projectId: project.id, ingestKey: ingest.key, readKey: read.key };
  } finally {
    await dispose();
  }
}
