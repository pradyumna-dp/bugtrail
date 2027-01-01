import type { Bugtrail } from 'bugtrail-core';

/** What answers for the dashboard: `loadInterface()` from `bugtrail-runtime-node`. */
export interface Interface {
  respond(method: string, pathname: string, headers: Headers): Response | undefined;
}

export interface LambdaOptions {
  ui?: Interface | undefined;
  /** The address people open, when another one is in front, such as CloudFront with your domain. */
  publicUrl?: string | undefined;
}

/** From a function URL or an HTTP API of API Gateway. */
interface EventV2 {
  version: '2.0';
  rawPath: string;
  rawQueryString?: string;
  cookies?: string[];
  headers: Record<string, string | undefined>;
  requestContext: { domainName?: string; http: { method: string; sourceIp?: string } };
  body?: string;
  isBase64Encoded?: boolean;
}
/** From a REST API of API Gateway, or a load balancer. */
interface EventV1 {
  httpMethod: string;
  path: string;
  headers?: Record<string, string | undefined> | null;
  multiValueHeaders?: Record<string, string[] | undefined> | null;
  queryStringParameters?: Record<string, string | undefined> | null;
  multiValueQueryStringParameters?: Record<string, string[] | undefined> | null;
  requestContext?: { elb?: unknown; identity?: { sourceIp?: string } };
  body?: string | null;
  isBase64Encoded?: boolean;
}
interface SqsEvent {
  Records: { eventSource?: string; messageId: string; body: string }[];
}

export type LambdaHandler = (event: unknown) => Promise<unknown>;

/**
 * Runs Bugtrail as a Lambda function. One function does everything, depending on what calls it: it
 * answers requests from a function URL, API Gateway or a load balancer, stores what comes from an SQS
 * queue, and deletes old errors when a schedule of EventBridge calls it.
 */
export function toLambdaHandler(bugtrail: Bugtrail, options: LambdaOptions = {}): LambdaHandler {
  const publicOrigin = options.publicUrl && new URL(options.publicUrl).origin;
  return async (event) => {
    if (isQueue(event)) return store(bugtrail, event);
    if (isSchedule(event)) {
      const result = await bugtrail.runMaintenance();
      console.log('[bugtrail] deleted expired data', JSON.stringify(result));
      return result;
    }
    if (!isV2(event) && !isV1(event)) throw new Error('Bugtrail does not know this kind of event');

    const { request, clientIp } = isV2(event)
      ? fromV2(event, publicOrigin)
      : fromV1(event, publicOrigin);
    const { pathname } = new URL(request.url);
    const response =
      options.ui?.respond(request.method, pathname, request.headers) ??
      // Without waitUntil: Lambda stops the function as soon as it has answered.
      (await bugtrail.fetch(request, { clientIp }));
    return toResult(response, isV2(event), isV1(event) && Boolean(event.multiValueHeaders));
  };
}

// Only AWS can make these: whatever somebody sends over HTTP arrives inside the events below.
const isObject = (event: unknown): event is Record<string, unknown> =>
  typeof event === 'object' && event !== null;
const isQueue = (event: unknown): event is SqsEvent =>
  isObject(event) &&
  Array.isArray(event.Records) &&
  (event as unknown as SqsEvent).Records.every(({ eventSource }) => eventSource === 'aws:sqs');
const isSchedule = (event: unknown) =>
  isObject(event) && (event.source === 'aws.events' || event.source === 'aws.scheduler');
const isV2 = (event: unknown): event is EventV2 =>
  isObject(event) && event.version === '2.0' && typeof event.rawPath === 'string';
const isV1 = (event: unknown): event is EventV1 =>
  isObject(event) && typeof event.httpMethod === 'string' && typeof event.path === 'string';

/** Names those that failed, so that SQS gives only these to the function again. */
async function store(bugtrail: Bugtrail, { Records }: SqsEvent) {
  const batchItemFailures: { itemIdentifier: string }[] = [];
  await Promise.all(
    Records.map(async ({ messageId, body }) => {
      try {
        await bugtrail.processJob(JSON.parse(body));
      } catch (error) {
        // processJob has reported its own errors.
        if (error instanceof SyntaxError) console.error('[bugtrail] not a job in the queue');
        batchItemFailures.push({ itemIdentifier: messageId });
      }
    }),
  );
  return { batchItemFailures };
}

function toRequest(
  method: string,
  origin: string,
  path: string,
  headers: Headers,
  body: string | null | undefined,
  isBase64: boolean | undefined,
): Request {
  const hasBody = body && method !== 'GET' && method !== 'HEAD';
  return new Request(origin + (path.startsWith('/') ? path : `/${path}`), {
    method,
    headers,
    ...(hasBody && { body: isBase64 ? Buffer.from(body, 'base64') : body }),
  });
}

function fromV2(event: EventV2, publicOrigin: string | undefined) {
  const { http, domainName } = event.requestContext;
  const headers = new Headers();
  for (const [name, value] of Object.entries(event.headers)) {
    if (value !== undefined) headers.set(name, value);
  }
  if (event.cookies) headers.set('cookie', event.cookies.join('; '));
  const origin = publicOrigin ?? `https://${headers.get('host') ?? domainName}`;
  const path = event.rawPath + (event.rawQueryString ? `?${event.rawQueryString}` : '');
  return {
    request: toRequest(http.method, origin, path, headers, event.body, event.isBase64Encoded),
    clientIp: http.sourceIp,
  };
}

function fromV1(event: EventV1, publicOrigin: string | undefined) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(event.headers ?? {})) {
    if (value !== undefined) headers.set(name, value);
  }
  for (const [name, values = []] of Object.entries(event.multiValueHeaders ?? {})) {
    headers.set(name, values.join(name.toLowerCase() === 'cookie' ? '; ' : ', '));
  }
  const fromBalancer = event.requestContext?.elb !== undefined;
  // API Gateway has decoded these, and a load balancer has not.
  const coded = (text: string) => (fromBalancer ? text : encodeURIComponent(text));
  const query = Object.entries(
    event.multiValueQueryStringParameters ??
      Object.fromEntries(
        Object.entries(event.queryStringParameters ?? {}).map(([name, value]) => [name, [value]]),
      ),
  )
    .flatMap(([name, values = []]) => values.map((value) => `${coded(name)}=${coded(value ?? '')}`))
    .join('&');
  const scheme = headers.get('x-forwarded-proto') === 'http' ? 'http' : 'https';
  const origin = publicOrigin ?? `${scheme}://${headers.get('host')}`;
  const path = event.path + (query ? `?${query}` : '');
  const { httpMethod, body, isBase64Encoded } = event;
  return {
    request: toRequest(httpMethod, origin, path, headers, body, isBase64Encoded),
    clientIp: fromBalancer
      ? // The load balancer adds whom it saw at the end.
        headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
      : event.requestContext?.identity?.sourceIp,
  };
}

async function toResult(response: Response, isV2: boolean, wantsLists: boolean) {
  const cookies = response.headers.getSetCookie();
  const headers = Object.fromEntries(
    [...response.headers].filter(([name]) => name !== 'set-cookie'),
  );
  const bytes = Buffer.from(await response.arrayBuffer());
  const isText =
    !response.headers.has('content-encoding') &&
    /^(?:text\/|application\/json|image\/svg)/.test(
      response.headers.get('content-type') ?? 'text/',
    );
  const result = {
    statusCode: response.status,
    body: bytes.toString(isText ? 'utf8' : 'base64'),
    isBase64Encoded: !isText,
  };
  if (isV2) return { ...result, headers, ...(cookies.length > 0 && { cookies }) };
  if (!wantsLists) {
    const [cookie] = cookies;
    return { ...result, headers: { ...headers, ...(cookie && { 'set-cookie': cookie }) } };
  }
  const multiValueHeaders = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, [value]]),
  );
  if (cookies.length > 0) multiValueHeaders['set-cookie'] = cookies;
  return { ...result, multiValueHeaders };
}
