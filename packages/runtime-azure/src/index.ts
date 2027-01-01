import type { Bugtrail } from 'bugtrail-core';

/** What answers for the dashboard: `loadInterface()` from `bugtrail-runtime-node`. */
export interface Interface {
  respond(method: string, pathname: string, headers: Headers): Response | undefined;
}

/** The parts of `HttpRequest` from `@azure/functions` that Bugtrail uses. */
export interface AzureRequest {
  method: string;
  url: string;
  headers: { forEach(callback: (value: string, name: string) => void): void };
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** What `app.http` of `@azure/functions` takes as the answer. */
export interface AzureResponse {
  status: number;
  headers: Record<string, string>;
  body?: Uint8Array<ArrayBuffer>;
}

export interface AzureOptions {
  ui?: Interface | undefined;
  /** The address people open, when another one is in front, such as Front Door with your domain. */
  publicUrl?: string | undefined;
}

/** Runs Bugtrail as the handler of an HTTP function, in version 4 of the Node.js model. */
export function toAzureHandler(bugtrail: Pick<Bugtrail, 'fetch'>, options: AzureOptions = {}) {
  const publicOrigin = options.publicUrl && new URL(options.publicUrl).origin;
  return async (incoming: AzureRequest): Promise<AzureResponse> => {
    const headers = new Headers();
    incoming.headers.forEach((value, name) => {
      headers.set(name, value);
    });
    const { origin, pathname, search } = new URL(incoming.url);
    const hasBody = incoming.method !== 'GET' && incoming.method !== 'HEAD';
    const request = new Request(`${publicOrigin ?? secure(origin, headers)}${pathname}${search}`, {
      method: incoming.method,
      headers,
      ...(hasBody && { body: await incoming.arrayBuffer() }),
    });
    const response =
      options.ui?.respond(request.method, pathname, request.headers) ??
      // Without waitUntil: nothing is sure to run after the answer.
      (await bugtrail.fetch(request, { clientIp: clientIp(headers) }));
    const body = new Uint8Array(await response.arrayBuffer());
    return {
      status: response.status,
      // Bugtrail sets one cookie at most, so none gets lost here.
      headers: Object.fromEntries(response.headers),
      ...(body.byteLength > 0 && { body }),
    };
  };
}

/** Azure ends the encryption before the function. */
const secure = (origin: string, headers: Headers) =>
  headers.get('x-forwarded-proto')?.split(',').at(-1)?.trim() === 'https'
    ? origin.replace(/^http:/, 'https:')
    : origin;

/** Azure adds whom it saw at the end, with a port. Anything before it can be made up. */
function clientIp(headers: Headers): string | undefined {
  const last = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
  if (!last) return undefined;
  return /^\[(.+)\](?::\d+)?$/.exec(last)?.[1] ?? last.replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1');
}
