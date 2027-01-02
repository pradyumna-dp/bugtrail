import { ConfigError } from 'bugtrail-core';
import { AddressError } from './databases.js';
import { type BugtrailServer, serve } from './serve.js';
import { settingsFrom } from './settings.js';

/** Starts a server from environment variables. Returns once it listens. */
export async function start(
  env: Record<string, string | undefined>,
  log: (message: string) => void = console.log,
): Promise<BugtrailServer> {
  const settings = await settingsFrom(env);
  try {
    if (settings.migrates) {
      for (const { name, migrate } of settings.databases) {
        const { applied } = await migrate();
        if (applied.length > 0) log(`[bugtrail] ${name ?? 'main'}: applied ${applied.join(', ')}`);
      }
    } else {
      await settings.config.storage.checkSchema();
    }
    const server = await serve(settings.config, { ...settings.serve, log });
    log(`[bugtrail] running at ${server.url}`);
    return {
      url: server.url,
      async close() {
        await server.close();
        await settings.close();
      },
    };
  } catch (error) {
    await settings.close();
    throw error;
  }
}

/** The command `bugtrail-server`. */
export async function main(): Promise<void> {
  try {
    process.loadEnvFile();
  } catch {
    // There need not be a file called .env.
  }
  let server: BugtrailServer;
  try {
    server = await start(process.env);
  } catch (error) {
    const isKnown =
      error instanceof AddressError ||
      error instanceof ConfigError ||
      (error as Error).name === 'SchemaOutdatedError';
    console.error(isKnown ? `Error: ${(error as Error).message}` : error);
    process.exitCode = 1;
    return;
  }
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      console.log('[bugtrail] stopping');
      // Something may still hold the process, such as a connection that does not end.
      void server.close().finally(() => process.exit(0));
    });
  }
}
