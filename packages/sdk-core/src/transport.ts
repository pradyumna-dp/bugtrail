import type { SdkEvent } from './event.js';

const MAX_QUEUED = 30;
const RETRY_DELAYS_MS = [1000, 3000, 9000];
const PAUSE_MS = 60_000;
/** A used-up daily quota can ask for hours; look again sooner in case the limit was raised. */
const MAX_WAIT_MS = 3_600_000;
const REQUEST_TIMEOUT_MS = 10_000;
/** Browsers refuse keepalive requests above 64 KB. */
const MAX_KEEPALIVE_BYTES = 60_000;

export interface TransportOptions {
  /**
   * True waits through failures and rate limits, for a page or server that stays around. False gives
   * up quickly and drops what is waiting, for code that has seconds to live.
   */
  patient: boolean;
  /** Lets a request outlive the page that sent it. Browsers only. */
  keepalive?: boolean;
  /** While the device is offline, returns a promise that resolves once it is online again. */
  offline?: () => Promise<void> | undefined;
  /** Replaces the global fetch. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export interface Transport {
  send(event: SdkEvent): void;
  /** Resolves once nothing is waiting to be sent, or after the timeout. */
  idle(timeoutMs: number): Promise<void>;
}

/**
 * Events given up on, by where they were going, until a send that works can say so. Kept here and not
 * in one transport, because a Worker makes a new one for every request.
 */
const lost = new Map<string, { count: number; since: string }>();

/**
 * Sends events one at a time. A failing server gets a few retries with growing waits, then the
 * event is dropped and sending pauses. The queue is capped, so an error loop stays cheap.
 */
export function createTransport(
  endpoint: string,
  key: string,
  options: TransportOptions,
): Transport {
  const { patient } = options;
  const retryDelays = patient ? RETRY_DELAYS_MS : [500];
  const queue: SdkEvent[] = [];
  let running: Promise<void> | null = null;
  const route = `${endpoint}\n${key}`;

  function lose(count: number) {
    if (count === 0) return;
    const known = lost.get(route);
    if (known) known.count += count;
    else lost.set(route, { count, since: new Date().toISOString() });
  }

  async function drain() {
    for (let event = queue.shift(); event; event = queue.shift()) {
      const delivered = await deliver(event);
      if (delivered) continue;
      lose(1);
      if (patient) await sleep(PAUSE_MS, true);
      else lose(queue.splice(0).length);
    }
  }

  /**
   * Returns true once the server has dealt with the event, and false when the server could not be
   * reached, kept failing or asked us to wait too long.
   */
  async function deliver(event: SdkEvent): Promise<boolean> {
    for (let attempt = 0; ; attempt++) {
      const offline = options.offline?.();
      if (offline) await offline;
      const dropped = lost.get(route);
      const told = dropped?.count ?? 0;
      const response = await post(JSON.stringify({ events: [event], ...(dropped && { dropped }) }));
      const status = response?.status ?? 0;
      if (response?.ok && dropped) {
        // More may have been lost while this was on its way.
        dropped.count -= told;
        if (dropped.count <= 0) lost.delete(route);
      }
      // A refusal such as 401 will not change on a retry, so the event is dropped.
      if (status > 0 && status < 500 && status !== 429) {
        if (!response?.ok) lose(1);
        return true;
      }
      const delay = retryDelays[attempt];
      if (delay === undefined || (status === 429 && !patient)) return false;
      // Spread out, so many browsers do not all return at the same moment.
      if (response && status === 429)
        await sleep(requestedWait(response) * (1 + Math.random() / 5), true);
      else await sleep(delay * (0.5 + Math.random() / 2), true);
    }
  }

  async function post(body: string): Promise<Response | null> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      const send = options.fetch ?? fetch;
      return await send(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-bugtrail-key': key },
        body,
        // Lets the request finish when the error happens as the page closes.
        ...(options.keepalive && {
          credentials: 'omit',
          keepalive: new Blob([body]).size < MAX_KEEPALIVE_BYTES,
        }),
        signal: abort.signal,
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    send(event) {
      if (queue.length >= MAX_QUEUED) return lose(1);
      queue.push(event);
      running ??= drain().finally(() => {
        running = null;
      });
    },
    async idle(timeoutMs) {
      if (running) await Promise.race([running, sleep(timeoutMs)]);
    },
  };
}

/** The wait a 429 response asks for, in milliseconds. */
function requestedWait(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return seconds > 0 ? Math.min(seconds * 1000, MAX_WAIT_MS) : PAUSE_MS;
}

/** With `background`, a Node process that has nothing else to do does not stay up for this. */
function sleep(ms: number, background = false): Promise<void> {
  return new Promise((resolve) => {
    const timer: unknown = setTimeout(resolve, ms);
    if (background && typeof timer === 'object' && timer && 'unref' in timer) {
      (timer as { unref(): void }).unref();
    }
  });
}
