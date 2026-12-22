import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { unstable_startWorker } from 'wrangler';
import { type LocalSetup, setUpLocalDatabase } from '../scripts/local-setup.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    server: LocalSetup & { url: string };
  }
}

/** Runs the example Worker with a real local D1 database, on a free port and in a fresh folder. */
export default async function setup(project: TestProject) {
  const configPath = fileURLToPath(new URL('../wrangler.toml', import.meta.url));
  const folder = await mkdtemp(join(tmpdir(), 'bugtrail-e2e-'));
  // getPlatformProxy uses the folder as it is; the dev server adds "v3" to it.
  const keys = await setUpLocalDatabase({
    configPath,
    allowedOrigins: ['http://localhost:5173'],
    persistPath: join(folder, 'v3'),
  });
  const worker = await unstable_startWorker({
    config: configPath,
    dev: { server: { port: 0 }, inspector: false, persist: folder, logLevel: 'error' },
  });
  await worker.ready;
  const url = (await worker.url).origin;
  project.provide('server', { ...keys, url });

  return async () => {
    await worker.dispose();
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
}
