import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Bugtrail } from 'bugtrail-core';
import type { Interface } from './interface.js';

/** What Express, Google Cloud Functions and others add to a request of Node. */
type NodeRequest = IncomingMessage & {
  /** Express changes `url` inside a router, and keeps the full one here. */
  originalUrl?: string;
  /** Google Cloud Functions has read the body already. */
  rawBody?: Uint8Array;
  /** Express and others put it here when something like `express.json()` ran before. */
  body?: unknown;
};

export interface NodeHandlerOptions {
  /**
   * The address people open, such as `https://errors.example.com`. Set it when a proxy or a load
   * balancer is in front, or logins can fail. Otherwise it is taken from each request.
   */
  publicUrl?: string | undefined;
  /**
   * How many proxies of your own are in front. Each adds the address it got a request from to the
   * header `X-Forwarded-For`; anything before those can be made up by the sender. Default: 0.
   */
  trustedProxies?: number;
  /**
   * Answers only once errors are stored. Needed where nothing runs after a response, as in most cloud
   * functions. By default the answer comes first.
   */
  storeBeforeAnswer?: boolean;
  /** The dashboard, from `loadInterface()`. */
  ui?: Interface | undefined;
  /** Hears about work that goes on after a response, so that a server can wait for it. */
  onBackground?: (work: Promise<unknown>) => void;
}

/** Puts Bugtrail into Node's own server, Express, Fastify, Koa or anything else that is built on it. */
export function toNodeHandler(bugtrail: Pick<Bugtrail, 'fetch'>, options: NodeHandlerOptions = {}) {
  const publicOrigin = options.publicUrl && new URL(options.publicUrl).origin;

  return async (incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> => {
    let response: Response;
    try {
      const request = toRequest(incoming, publicOrigin, options.trustedProxies ?? 0);
      if (!request) return end(outgoing, 400, 'Bad request');
      const { pathname } = new URL(request.url);
      const page = options.ui?.respond(request.method, pathname, request.headers);
      response =
        page ??
        (await bugtrail.fetch(request, {
          ...(!options.storeBeforeAnswer && {
            waitUntil: (work: Promise<unknown>) => options.onBackground?.(work),
          }),
          clientIp: clientIp(incoming, options.trustedProxies ?? 0),
        }));
    } catch (error) {
      console.error('[bugtrail]', error);
      return end(outgoing, 500, 'Something went wrong; see the server log');
    }
    await send(response, outgoing);
    // What is left of the body would block the connection for the requests after it.
    incoming.resume();
  };
}

function toRequest(
  incoming: NodeRequest,
  publicOrigin: string | undefined,
  trustedProxies: number,
): Request | null {
  const path = incoming.originalUrl ?? incoming.url ?? '/';
  const headers = new Headers();
  try {
    for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
      const name = incoming.rawHeaders[i] ?? '';
      // HTTP/2 names the path and method like headers.
      if (!name.startsWith(':')) headers.append(name, incoming.rawHeaders[i + 1] ?? '');
    }
    const method = incoming.method ?? 'GET';
    const hasBody = method !== 'GET' && method !== 'HEAD';
    // Joined as text, because "//other.example" would count as another host.
    const url = (publicOrigin ?? originOf(incoming, trustedProxies)) + path;
    if (!path.startsWith('/')) return null;
    return new Request(url, {
      method,
      headers,
      ...(hasBody && { body: bodyOf(incoming), duplex: 'half' }),
    } as RequestInit);
  } catch {
    // Such as a host or a method that the web standard does not allow.
    return null;
  }
}

function originOf(incoming: IncomingMessage, trustedProxies: number): string {
  const forwarded = trustedProxies > 0 && incoming.headers['x-forwarded-proto'];
  const isSecure = forwarded
    ? String(forwarded).split(',').at(-1)?.trim() === 'https'
    : 'encrypted' in incoming.socket;
  const host = incoming.headers.host ?? incoming.headers[':authority'] ?? 'localhost';
  return `${isSecure ? 'https' : 'http'}://${String(host)}`;
}

function bodyOf(incoming: NodeRequest): BodyInit {
  if (incoming.rawBody) return incoming.rawBody as Uint8Array<ArrayBuffer>;
  if (incoming.readableEnded && incoming.body !== undefined) {
    const { body } = incoming;
    if (typeof body === 'string') return body;
    return body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body);
  }
  // Reading can stop early, when a body is too large. The connection has to live on for the answer.
  let chunks: AsyncIterator<Uint8Array> | undefined;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        chunks ??= incoming.iterator({ destroyOnReturn: false });
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(new Uint8Array(value));
      },
      async cancel() {
        await chunks?.return?.();
      },
    },
    // Nothing is read before somebody asks, so that a refused body can simply be skipped.
    { highWaterMark: 0 },
  );
}

/** The sender, as far as it can be trusted: what the outermost proxy of your own saw. */
function clientIp(incoming: IncomingMessage, trustedProxies: number): string | undefined {
  const seen = incoming.socket?.remoteAddress;
  const forwarded = String(incoming.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean);
  const address = trustedProxies > 0 ? forwarded.at(-trustedProxies) : seen;
  // An IPv4 address, as a server that also listens on IPv6 writes it.
  return address?.replace(/^::ffff:(?=\d+\.)/, '') || undefined;
}

async function send(response: Response, outgoing: ServerResponse) {
  outgoing.statusCode = response.status;
  for (const [name, value] of response.headers) {
    if (name !== 'set-cookie') outgoing.setHeader(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) outgoing.setHeader('set-cookie', cookies);
  const body = response.body ? new Uint8Array(await response.arrayBuffer()) : undefined;
  outgoing.end(body);
}

function end(outgoing: ServerResponse, status: number, message: string): void {
  outgoing.statusCode = status;
  outgoing.setHeader('content-type', 'text/plain; charset=utf-8');
  outgoing.end(message);
}
