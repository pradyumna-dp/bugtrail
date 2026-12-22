import type { WebEvent } from './event.js';

const MAX_QUEUED = 30;
const RETRY_DELAYS_MS = [1000, 3000, 9000];
const PAUSE_MS = 60_000;
/** A used-up daily quota can ask for hours; look again sooner in case the limit was raised. */
const MAX_WAIT_MS = 3_600_000;
const REQUEST_TIMEOUT_MS = 10_000;
/** Browsers refuse keepalive requests above 64 KB. */
const MAX_KEEPALIVE_BYTES = 60_000;

export interface Transport {
  send(event: WebEvent): void;
  /** Resolves once nothing is waiting to be sent, or after the timeout. */
  idle(timeoutMs: number): Promise<void>;
}

/**
 * Sends events one at a time. A failing server gets a few retries with growing waits, then the
 * event is dropped and sending pauses. The queue is capped, so an error loop stays cheap.
 */
export function createTransport(endpoint: string, key: string): Transport {
  const queue: WebEvent[] = [];
  let running: Promise<void> | null = null;

  async function drain() {
    for (let event = queue.shift(); event; event = queue.shift()) {
      const delivered = await deliver(event);
      if (!delivered) await sleep(PAUSE_MS);
    }
  }

  /** Returns false when the server could not be reached or kept failing. */
  async function deliver(event: WebEvent): Promise<boolean> {
    const body = JSON.stringify({ events: [event] });
    for (let attempt = 0; ; attempt++) {
      const response = await post(body);
      const status = response?.status ?? 0;
      // A refusal such as 401 will not change on a retry, so the event is dropped.
      if (status > 0 && status < 500 && status !== 429) return true;
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined) return false;
      // Spread out, so many browsers do not all return at the same moment.
      if (response && status === 429)
        await sleep(requestedWait(response) * (1 + Math.random() / 5));
      else await sleep(delay * (0.5 + Math.random() / 2));
    }
  }

  async function post(body: string): Promise<Response | null> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-bugtrail-key': key },
        body,
        credentials: 'omit',
        // Lets the request finish when the error happens as the page closes.
        keepalive: new Blob([body]).size < MAX_KEEPALIVE_BYTES,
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
      if (queue.length >= MAX_QUEUED) return;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
