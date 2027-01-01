export interface FailedRequest {
  method: string;
  /** Without the query, the fragment and any password, because they often hold private data. */
  url: URL;
  /** Null when no answer came at all. */
  status: number | null;
  /** What `fetch` rejected with, if it did. */
  error?: unknown;
}

interface Watch {
  /** Requests to these addresses are left alone. */
  ignores(url: string): boolean;
  /** Called from the wrapper, so the frame above is the code that made the request. */
  report(request: FailedRequest, madeAt: Error): void;
}

const isFailure = (status: number) => status >= 500;

/** Null for an address that a request cannot go to over the network. */
function describe(method: string, address: string): Omit<FailedRequest, 'status'> | null {
  try {
    const url = new URL(address, document.baseURI);
    if (!/^https?:$/.test(url.protocol)) return null;
    url.search = '';
    url.hash = '';
    url.username = '';
    url.password = '';
    return { method: method.toUpperCase(), url };
  } catch {
    return null;
  }
}

/**
 * Watches `fetch` and `XMLHttpRequest` for requests that the server failed or that got no answer. The
 * app sees exactly what it would see without this. Returns a function that stops it.
 */
export function watchRequests({ ignores, report }: Watch): () => void {
  let isLeaving = false;
  const leave = () => {
    isLeaving = true;
  };
  const stay = () => {
    isLeaving = false;
  };
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', stay);
  /** No answer is only the server's or the network's fault when neither the device nor the page is gone. */
  const isExpected = () => isLeaving || navigator.onLine === false;

  const tell = (request: FailedRequest, madeAt: Error) => {
    try {
      if (!ignores(request.url.href)) report(request, madeAt);
    } catch {
      // Watching a request must never break it.
    }
  };

  const originalFetch = window.fetch;
  const watchedFetch: typeof fetch = function (this: unknown, input, init) {
    const madeAt = new Error();
    const answer = originalFetch.call(this === undefined ? window : (this as Window), input, init);
    const request = input instanceof Request ? input : null;
    const about = describe(init?.method ?? request?.method ?? 'GET', request?.url ?? String(input));
    if (about) {
      // On the side, so that the app gets the very promise that fetch made.
      answer.then(
        ({ status }) => {
          if (isFailure(status)) tell({ ...about, status }, madeAt);
        },
        (error: unknown) => {
          const wasCancelled = (error as { name?: unknown } | null)?.name === 'AbortError';
          if (!wasCancelled && !isExpected()) tell({ ...about, status: null, error }, madeAt);
        },
      );
    }
    return answer;
  };
  window.fetch = watchedFetch;

  const xhr = globalThis.XMLHttpRequest?.prototype;
  const originalOpen = xhr?.open;
  const originalSend = xhr?.send;
  const opened = new WeakMap<XMLHttpRequest, ReturnType<typeof describe>>();
  function watchedOpen(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    opened.set(this, describe(method, String(url)));
    return (originalOpen as (...args: unknown[]) => void).call(this, method, url, ...rest);
  }
  function watchedSend(this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    const about = opened.get(this);
    if (about) {
      const madeAt = new Error();
      const once = { once: true };
      this.addEventListener(
        'load',
        () => {
          if (isFailure(this.status)) tell({ ...about, status: this.status }, madeAt);
        },
        once,
      );
      const onSilence = () => {
        if (!isExpected()) tell({ ...about, status: null }, madeAt);
      };
      this.addEventListener('error', onSilence, once);
      this.addEventListener('timeout', onSilence, once);
    }
    return originalSend.call(this, body);
  }
  if (xhr) {
    xhr.open = watchedOpen as typeof xhr.open;
    xhr.send = watchedSend;
  }

  return () => {
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('pageshow', stay);
    // Something else may have wrapped them since; taking that away would break it.
    if (window.fetch === watchedFetch) window.fetch = originalFetch;
    if (xhr && xhr.open === (watchedOpen as typeof xhr.open)) xhr.open = originalOpen;
    if (xhr && xhr.send === watchedSend) xhr.send = originalSend;
  };
}
