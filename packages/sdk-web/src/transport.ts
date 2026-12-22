import type { WebEvent } from './event.js';

const MAX_QUEUED = 30;
const RETRY_DELAYS_MS = [1000, 3000, 9000];
const PAUSE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
/** Browsers refuse keepalive requests above 64 KB. */
const MAX_KEEPALIVE_BYTES = 60_000;

export interface Transport {
  send(event: WebEvent): void;
  /** Resolves once nothing is waiting to be sent. */
  idle(): Promise<void>;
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
      const status = await post(body);
      // A refusal such as 401 will not change on a retry, so the event is dropped.
      if (status !== null && status < 500 && status !== 429) return true;
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined) return false;
      // Spread out, so many browsers do not all return at the same moment.
      await sleep(delay * (0.5 + Math.random() / 2));
    }
  }

  async function post(body: string): Promise<number | null> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-bugtrail-key': key },
        body,
        credentials: 'omit',
        // Lets the request finish when the error happens as the page closes.
        keepalive: new Blob([body]).size < MAX_KEEPALIVE_BYTES,
        signal: abort.signal,
      });
      return response.status;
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
    async idle() {
      while (running) await running;
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
