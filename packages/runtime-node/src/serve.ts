import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  type BugtrailConfig,
  type ConsumableQueue,
  createBugtrail,
  type QueueConsumer,
} from 'bugtrail-core';
import { toNodeHandler } from './handler.js';
import { type Interface, loadInterface } from './interface.js';

/** `ingest` answers requests, `worker` stores queued events and cleans up, and `all` does both. */
export type Role = 'all' | 'ingest' | 'worker';

export interface ServeOptions {
  /** Default: 8080. With 0, the system picks a free one. */
  port?: number;
  /** The network address to listen on. Default: all. */
  host?: string;
  role?: Role;
  publicUrl?: string;
  trustedProxies?: number;
  /** The dashboard, or false to leave it out. By default, that of the package `bugtrail-ui`. */
  ui?: Interface | false;
  log?: (message: string) => void;
}

export interface BugtrailServer {
  url: string;
  /** Ends gracefully: no new requests or jobs, and time for those that are under way. */
  close(): Promise<void>;
}

const HOUR_MS = 3_600_000;
/** Kubernetes and Docker give 30 and 10 seconds. What is queued is safe even when this is too short. */
const CLOSE_MS = 8_000;

/** Runs Bugtrail as a server of its own: the API, the dashboard, the queue and the hourly cleanup. */
export async function serve(
  config: BugtrailConfig,
  options: ServeOptions = {},
): Promise<BugtrailServer> {
  const { port = 8080, host, role = 'all', log = console.log } = options;
  const onError = config.onError ?? ((error: unknown) => console.error('[bugtrail]', error));
  const queue = config.queue as ConsumableQueue | undefined;
  const canConsume = typeof queue?.consume === 'function';
  if (role !== 'all' && !canConsume) {
    throw new Error(`The role "${role}" needs a queue, because other servers do the rest.`);
  }

  const bugtrail = createBugtrail(config);
  const background = new Set<Promise<unknown>>();
  const keep = (work: Promise<unknown>) => {
    background.add(work);
    work.catch(() => {}).finally(() => background.delete(work));
  };
  const answers = role !== 'worker';
  const handle = toNodeHandler(bugtrail, {
    publicUrl: options.publicUrl,
    trustedProxies: options.trustedProxies ?? 0,
    ui: answers && options.ui !== false ? (options.ui ?? loadInterface(config)) : undefined,
    onBackground: keep,
  });

  let isClosing = false;
  const server = createServer((request, response) => {
    const path = (request.url ?? '').split('?')[0];
    // Says only that the process runs. Starting it again would not bring back a lost database.
    if (path === '/livez') return void response.end('ok');
    if (isClosing && path === `${config.basePath ?? ''}/healthz`) {
      response.statusCode = 503;
      return void response.end('closing');
    }
    if (!answers && path !== `${config.basePath ?? ''}/healthz`) {
      response.statusCode = 404;
      return void response.end('This server only stores events');
    }
    void handle(request, response).catch(onError);
  });
  await listen(server, port, host);

  let consumer: QueueConsumer | undefined;
  let stopCleaning = () => {};
  if (role !== 'ingest') {
    if (canConsume) consumer = queue.consume((job) => bugtrail.processJob(job), { onError });
    stopCleaning = everyHour(async () => {
      const result = await bugtrail.runMaintenance();
      log(`[bugtrail] deleted expired data ${JSON.stringify(result)}`);
    }, onError);
  }

  const { port: actual } = server.address() as AddressInfo;
  let closing: Promise<void> | undefined;
  return {
    url: options.publicUrl?.replace(/\/$/, '') ?? `http://localhost:${actual}`,
    close() {
      closing ??= (async () => {
        isClosing = true;
        stopCleaning();
        const done = (async () => {
          const closed = new Promise((resolve) => server.close(resolve));
          server.closeIdleConnections();
          await Promise.all([closed, consumer?.stop()]);
          await Promise.allSettled(background);
        })();
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          done,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, CLOSE_MS);
          }),
        ]);
        clearTimeout(timer);
        server.closeAllConnections();
      })();
      return closing;
    },
  };
}

function listen(server: Server, port: number, host: string | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

/** Starts at a random minute, so that several servers do not all clean up at the same moment. */
function everyHour(work: () => Promise<void>, onError: (error: unknown) => void): () => void {
  let timer: NodeJS.Timeout;
  const next = (ms: number) => {
    timer = setTimeout(() => {
      next(HOUR_MS);
      work().catch(onError);
    }, ms);
    timer.unref();
  };
  next((1 + Math.random() * 9) * 60_000);
  return () => clearTimeout(timer);
}
